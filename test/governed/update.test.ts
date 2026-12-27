// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '../../src/core/model/types';
import { named } from '../../src/core/stored/names';
import { protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../../src/storage/postgresProtection';
import type { Connection } from '../../src/storage/postgresRepository';
import { SCHEMA } from '../../src/storage/postgresTables';
import { removeSymbolList, setSymbolList } from '../../src/core/bindings/edit';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { changeId } from '../../src/core/diff';
import { discreteVariables, withDiscreteName } from '../../src/core/discreteVariables';
import { made } from '../integrationFixture';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { asBefore3, rightsIn } from '../rightsIn';
import { setting, type Setting, type Who } from './setting';

/**
 * A database that version 0.0.30 protected (form 1) and that is brought to the form of today, with a governed project in it that people work
 * on (#338). What the script says and refuses is also in test/protectionUpdate.test.ts, on the embedded engine.
 */

const HEALTHY = 'ICD-DSC-0001';

describe.skipIf(!hasReal)('a governed project whose protection is brought up to date', () => {
  let s: Setting;
  let admin: Connection;
  let id: number;
  let name: string;
  const open = (who: Who) => checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who) }));
  const load = async (who: Who) => { const x = (await open(who).load())!; return { ...x, project: named(x.project) }; };
  const why = (work: Promise<unknown>) => work.then(() => 'done', (e: Error) => e.message);
  const run = async (on: Connection, sql = protectionUpdateScript()) => { const said = await why(on.query(s.own(sql))); if (said !== 'done') await on.query('rollback'); return said; };
  const withName = (p: Project) => withDiscreteName(p, 'FCC-A', HEALTHY, { variable: 'dout.healthy' });
  const form = async () => (await s.server.sql('select format from icd_governed.meta'))[0].format;
  /** All that must stay to the letter. */
  const kept = async () => {
    const all: unknown[] = [];
    for (const t of ['project_parts', 'history', 'baselines', 'approval_records', 'dispositions', 'software_mappings']) all.push(await s.server.sql(`select x::text from ${SCHEMA}.${t} x where project_id = $1 order by 1`, [id]));
    all.push(await s.server.sql('select project_id, commit_no, checksum, policy_no, decisions_no, required, self_approval from icd_governed.projects'), await s.server.sql('select * from icd_governed.rights order by login, what, role'));
    all.push(await s.server.sql(`select number, sum, data::text from icd_governed.events where action <> 'protected' order by project_id, number`));
    return all;
  };
  const integration = async () => (await s.server.sql(`select x::text as x from ${SCHEMA}.integration_records x where project_id = $1 order by 1`, [id])).map((r) => r.x as string);
  const number = async () => Number((await s.server.sql(`select data ->> 'format' as n from ${SCHEMA}.integration_records where project_id = $1 and kind = 'format'`, [id]))[0].n);
  const withList = (p: Project, target: string, names: string[]) => made(setSymbolList(p, { id: target, file: 'build.csv', read: '2026-01-02T03:04:05.000Z', symbols: names.map((x) => ({ name: x })) })).project;
  /** A row with SQL of one's own. */
  const put = (who: Who, kind: string, record: string, data: object) => s.at[who].query(`insert into ${SCHEMA}.integration_records (project_id, kind, id, data) values ($1, $2, $3, $4) on conflict (project_id, kind, id) do update set data = excluded.data`, [id, kind, record, JSON.stringify(data)]);
  const sound = async () => [(await s.rows('eve', 'select icd_governed.problems($1) as x', [id])).map((r) => r.x), (await s.rows('eve', 'select icd_governed.verify($1) as x', [id])).map((r) => r.x)];
  const counting = async () => (await load('eve')).governed!.approvals.filter((a) => a.counts).map((a) => a.role).sort();

  beforeAll(async () => {
    s = await setting({ change: (sql) => sql.replace(protectionForms(), () => protectionForms(1)) });
    admin = await s.server.connect();
    ({ id, name } = await s.governed(releasable()));
    await s.usualRights(id);
    // A commit, a release and approvals that count, all made under form 1.
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(id, who, role)).toMatchObject({ ok: true });
    expect(await s.release(id, 'max', 'R1')).toMatchObject({ ok: true });
  }, 60_000);
  afterAll(async () => { admin?.close(); await s?.stop(); });

  it('takes no variable of a discrete before, neither through the workbench nor past it', async () => {
    expect(await form()).toBe(1);
    const was = await load('ann');
    const before = await kept();
    expect(await open('ann').conversion!(withName(was.project))).toBeUndefined();
    expect(await why(open('ann').save(withName(was.project), was.revision))).toContain('icd-workbench govern update');
    const row = [id, `x|${HEALTHY}`, JSON.stringify({ device: 'ICD-DEV-0004', discreteId: HEALTHY, variable: 'x' })];
    expect(await why(s.at.ann.query(`insert into ${SCHEMA}.software_mappings (project_id, record, copy, position, data) values ($1, $2, 0, 1, $3)`, row))).not.toBe('done');
    expect(await why(s.at.ann.query(`update ${SCHEMA}.projects set format = 1006 where id = $1`, [id]))).not.toBe('done');
    expect(await kept()).toEqual(before);
  });

  it('takes no list of names before, and says what to do', async () => {
    const before = [await kept(), await integration()];
    const was = await load('ann');
    expect(was.governed).toMatchObject({ oldRules: true, updateDue: true });
    const said = await why(open('ann').save(withList(was.project, 'ICD-TGT-0001', ['a']), was.revision));
    expect(said).toMatch(/^Nothing was written\..*does not take lists of names.*icd-workbench govern update.*Your edits are still in the workbench\.$/);
    expect(await why(put('ann', 'format', 'integration', { format: 3 }))).toContain('could not read');
    expect([await kept(), await integration()]).toEqual(before);
  });

  it('is changed by an administrator alone', async () => {
    const before = [await kept(), await rightsIn(s.server)];
    for (const who of ['manager', 'ann'] as const) expect(await run(s.at[who])).not.toBe('done');
    expect(await run(admin, protectionUpdateScript(true))).toBe('done');
    expect([await form(), await kept(), await rightsIn(s.server)]).toEqual([1, ...before]);
  });

  it('waits for a save that is under way, and a second run at the same time finds it done', async () => {
    const [before, rights, approvals] = [await kept(), await rightsIn(s.server), await counting()];
    expect(approvals).toEqual(['Safety', 'Systems']);
    const other = await s.server.connect();
    try {
      await s.at.ann.query('begin');
      await s.at.ann.query(`select id from ${SCHEMA}.projects where id = $1 for update`, [id]);
      let ended = 0;
      const runs = Promise.all([admin, other].map((x) => run(x).finally(() => { ended += 1; })));
      await new Promise((done) => setTimeout(done, 500));
      expect([ended, await why(s.at.ann.query('select 1'))]).toEqual([0, 'done']);
      await s.at.ann.query('commit');
      const said = (await runs).sort();
      expect(said).toEqual([expect.stringContaining('up to date already. Nothing was changed.'), 'done']);
    } finally { other.close(); }
    expect(await form()).toBe(PROTECTION_FORMAT);
    // No record, right, rule or approval is another one, and nobody may do more than before.
    expect(await kept()).toEqual(before);
    expect(asBefore3(await rightsIn(s.server))).toEqual(asBefore3(rights));
    expect(await counting()).toEqual(approvals);
    // The commit of this test holds what is not in the working copy, and nobody was noted for the difference.
    expect(await sound()).toEqual([[expect.stringContaining('edits that nobody is noted for')], []]);
    await s.settle(id, ['ann']);
    expect(await counting()).toEqual(approvals);
    expect(await sound()).toEqual([[], []]);
    expect(await s.events(id, 'protected')).toContainEqual(expect.objectContaining({ protection: PROTECTION_FORMAT }));
  }, 30_000);

  it('takes lists of names afterwards, changes and removes them, and touches no approval, release or sum with it', async () => {
    const [before, approvals, none] = [await kept(), await counting(), await integration()];
    expect(approvals).toEqual(['Safety', 'Systems']);
    const [ONE, TWO] = ['ICD-TGT-0001', 'ICD-TGT-0002'];
    const does = async (who: Who, change: (p: Project) => Project) => { const was = await load(who); return open(who).save(change(was.project), was.revision); };
    const same = async () => { expect(await kept()).toEqual(before); expect(await counting()).toEqual(approvals); expect(await sound()).toEqual([[], []]); };
    expect((await load('ann')).governed!.oldRules).toBeUndefined();
    expect((await load('ann')).governed!.updateDue).toBeUndefined();

    await does('ann', (p) => withList(withList(p, ONE, ['a', 'b']), TWO, ['s']));
    expect((await s.server.sql(`select saved_by from ${SCHEMA}.projects where id = $1`, [id]))[0].saved_by).toBe(s.as('ann'));
    expect([await number(), (await load('eve')).project.symbolLists!.map((x) => x.symbols.length)]).toEqual([3, [2, 1]]);
    await same();
    await does('bob', (p) => withList(p, ONE, ['c']));
    expect((await s.server.sql(`select saved_by from ${SCHEMA}.projects where id = $1`, [id]))[0].saved_by).toBe(s.as('bob'));
    await same();

    // Whoever may only read, approve or release writes none, neither through the workbench nor past it.
    const held = await integration();
    const list = (more = {}) => ({ id: ONE, file: 'b.csv', read: '2026-01-02', symbols: [{ name: 'x' }], ...more });
    for (const who of ['eve', 'rita', 'max'] as const) {
      expect(await why(does(who, (p) => withList(p, ONE, ['mine'])))).toContain('no right to edit');
      expect(await why(put(who, 'symbolList', ONE, list()))).not.toBe('done');
      expect(['denied', 0]).toContain(await s.attempt(who, `delete from ${SCHEMA}.integration_records where project_id = $1`, [id]));
    }
    // What makes no sense is refused, and so is a number that does not fit what is there.
    for (const data of [list({ more: 1 }), list({ symbols: [{ name: 'x', access: 'rw' }] }), list({ symbols: [{ name: 'x', more: 1 }] }), list({ id: TWO }), { ...list(), file: undefined }]) expect(await why(put('ann', 'symbolList', ONE, data))).toContain('could not read');
    for (const n of [2, 1]) expect(await why(put('ann', 'format', 'integration', { format: n }))).toContain('needs integration data in format 3');
    expect(await why(put('ann', 'format', 'integration', { format: 4 }))).toContain('could not read');
    expect(await why(s.at.ann.query(`delete from ${SCHEMA}.integration_records where project_id = $1 and kind = 'format'`, [id]))).toContain('does not go back');
    expect(await why(s.at.ann.query(`update ${SCHEMA}.integration_records set id = 'x' where project_id = $1 and kind = 'format'`, [id]))).not.toBe('done');
    expect(await integration()).toEqual(held);

    // One list left keeps the number, and the last one lets it go.
    await does('ann', (p) => removeSymbolList(p, TWO).project!);
    expect(await number()).toBe(3);
    await does('ann', (p) => removeSymbolList(p, ONE).project!);
    expect(await number()).toBe(1);
    expect((await integration()).filter((x) => !x.includes('"format"'))).toEqual(none.filter((x) => !x.includes('"format"')));
    expect(await why(put('ann', 'symbolList', ONE, list()))).toContain('format 3');

    // Not below 2 while a binding says its path, and never down from 2.
    const device = (await load('ann')).project.devices[0].uid!;
    const binding = { id: 'ICD-BND-900001', target: ONE, device, signalId: 'ICD-SIG-0611', path: 'a', unassigned: true };
    await put('ann', 'format', 'integration', { format: 3 });
    await put('ann', 'signalBinding', binding.id, binding);
    expect(await why(put('ann', 'format', 'integration', { format: 1 }))).toContain('does not go back');
    await put('ann', 'format', 'integration', { format: 2 });
    await s.at.ann.query(`delete from ${SCHEMA}.integration_records where project_id = $1 and kind = 'signalBinding' and id = $2`, [id, binding.id]);
    expect(await why(put('ann', 'format', 'integration', { format: 1 }))).toContain('does not go back');
    expect(await number()).toBe(2);
    await same();
  }, 60_000);

  it('takes the variable afterwards from who may edit, with a commit, approvals and a release, and from nobody else', async () => {
    const seen = await load('eve');
    expect(await why(open('eve').save(withName(seen.project), seen.revision))).toContain('no right to edit');
    const earlier = await s.server.sql(`select record, data::text from ${SCHEMA}.baselines where project_id = $1`, [id]);
    const was = await load('ann');
    const next = withName(was.project);
    expect(await open('ann').conversion!(next)).toContain('Earlier versions');
    await open('ann').save(commitChanges(next, pendingChanges(next).map(changeId), { message: 'Names', author: 'Ann', date: '2026-01-02T03:04:05.000Z' }), was.revision);
    expect((await s.server.sql(`select format from ${SCHEMA}.projects where id = $1`, [id]))[0].format).toBe(1006);
    expect(discreteVariables((await load('eve')).project.committed)).toHaveLength(1);
    // As every commit it ends the approvals.
    expect(await counting()).toEqual([]);
    expect(await s.release(id, 'max', 'R2')).toMatchObject({ ok: false });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(id, who, role)).toMatchObject({ ok: true });
    expect(await s.release(id, 'max', 'R2')).toMatchObject({ ok: true });
    const now = await s.server.sql(`select record, data::text from ${SCHEMA}.baselines where project_id = $1`, [id]);
    for (const x of earlier) expect(now.map((y) => y.data)).toContain(x.data);
    expect(await sound()).toEqual([[], []]);
    // Still closed for what makes no sense, and for records.
    const odd = JSON.stringify({ device: 'ICD-DEV-0004', discreteId: HEALTHY, variable: 'x', type: 'bool' });
    expect(await why(s.at.ann.query(`update ${SCHEMA}.software_mappings set data = $2 where project_id = $1 and data ->> 'discreteId' is not null`, [id, odd]))).not.toBe('done');
    expect([0, 'denied']).toContain(await s.attempt('ann', `delete from ${SCHEMA}.history where project_id = $1`, [id]));
  });
});
