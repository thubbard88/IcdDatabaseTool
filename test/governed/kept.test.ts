// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GovernedAct } from '../../src/core/model/governed';
import { prepareSave } from '../../src/extension/prepareSave';
import type { Project } from '../../src/model/types';
import { deepText, LIMITS } from '../../src/storage/acts';
import { FORM, named } from '../../src/storage/names';
import { changeId } from '../../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../../src/webview/lib/changes';
import { checksum } from '../../src/webview/lib/sha256';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { setting, type Setting, type Who } from './setting';

/** What a third review found about records that stay for good: how deep they are, what they are called, and what fills the refusals. */

const DECISION = { finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'x', date: '2020-01-01' };
/** A value that is so many levels of lists. As text, as it is too deep for some of what works with values. */
const nested = (levels: number) => '['.repeat(levels) + ']'.repeat(levels);
const withDeep = (value: object, levels: number) => JSON.stringify({ ...value, q: 'HERE' }).replace('"HERE"', nested(levels));

describe.skipIf(!hasReal)('a governed project', () => {
  let s: Setting;
  let p: number;
  let name: string;
  const open = (who: Who, project = name) => checked(postgresRepository(project, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who) }));
  const designNow = async () => (await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]))[0].value as { signals: object[] };
  const recordOf = (design: unknown, more: object = {}) => ({ id: 'x1', rev: 'x1', format: FORM, message: 'm', changes: [] as object[], design: checksum(design), ...more });
  const send = (record: string, design: unknown) => s.call('ann', 'commit', p, 1, record, typeof design === 'string' ? design : JSON.stringify(design));
  const govern = (id: number) => s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, s.as('manager')]).then(() => 'governed', (e: Error) => e.message);

  beforeAll(async () => { s = await setting(); }, 60_000);
  beforeEach(async () => { ({ id: p, name } = await s.governed(releasable())); await s.usualRights(p); });
  afterAll(() => s?.stop());

  describe('takes nothing so deep that nobody could open it', () => {
    const LEVELS = [LIMITS.depth, 3000, 6000];

    it('in a commit, its changes or its design', async () => {
      const design = await designNow();
      const why = deepText('Something in the commit');
      for (const n of LEVELS) {
        expect([n, await send(withDeep(recordOf(design), n), design)]).toEqual([n, { ok: false, why }]);
        expect([n, await send(JSON.stringify(recordOf(design, { changes: [{ path: ['signals', 'x'], after: 'HERE' }] })).replace('"HERE"', nested(n)), design)]).toEqual([n, { ok: false, why }]);
        expect([n, await send(JSON.stringify(recordOf(design)), withDeep(design, n))]).toEqual([n, { ok: false, why }]);
      }
      expect(await open('eve').load()).toBeTruthy();
      // As deep as it may be: the list of lists is one level down.
      expect(await send(withDeep(recordOf(design), LIMITS.depth - 1), design)).toMatchObject({ ok: true });
      expect((await open('eve').load())!.project.history[0].rev).toBe('x1');
    });

    it('in an accepted warning, or in what the checks found', async () => {
      await s.commit(p, 'ann', 'c1');
      for (const n of LEVELS) expect([n, await s.call('ann', 'decide', p, 'rule/x', withDeep(DECISION, n), 'x')]).toEqual([n, { ok: false, why: deepText('What is said about the warning') }]);
      for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(p, who, role)).toMatchObject({ ok: true });
      const now = await s.state(p);
      for (const n of LEVELS) expect([n, await s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '1', withDeep({ errors: 0, warnings: 0 }, n), 'x')]).toEqual([n, { ok: false, why: deepText('What the checks found') }]);
      expect(await s.release(p, 'max', '1')).toMatchObject({ ok: true });
    });

    const row = `(project_id, record, position, data) values ($1, 'odd', 99, $2)`;
    const ways: [string, string, object | undefined][] = [
      ['a commit', `insert into icd_workbench.history ${row}`, { rev: 'odd', message: 'x' }],
      ['a release', `insert into icd_workbench.baselines ${row}`, { label: 'odd', state: 'Superseded' }],
      ['an accepted warning', `insert into icd_workbench.dispositions ${row}`, { ...DECISION, finding: 'odd' }],
      ['a part that no version knows', `insert into icd_workbench.project_parts (project_id, name, kind, value) values ($1, 'odd', 'value', $2)`, {}],
      ['a kind of integration data that no version knows', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'odd', 'odd', $2)`, {}],
    ];
    it.each(ways)('in a project that is to be governed: %s', async (_what, sql, value) => {
      const { id } = await s.project(releasable());
      expect(await s.attempt('ann', sql, [id, withDeep(value!, 3000)])).toBe(1);
      expect(await govern(id)).toMatch(/ICD Workbench could not read .*odd.* Nothing was changed\./);
    });

    it('in the working copy, also in what no version knows', async () => {
      for (const [, sql, value] of ways.slice(3)) expect(await s.at.ann.query(sql, [p, withDeep(value!, 3000)]).then(() => 'taken', (e: Error) => e.message)).toContain('could not read odd');
      expect(await open('eve').load()).toBeTruthy();
    });

    it('and the workbench says so before it sends it', async () => {
      const change = (q: Project, more: object): Project => { const edited = { ...q, signals: q.signals.map((x, i) => (i ? x : { ...x, ...more })) }; return commitChanges(edited, pendingChanges(edited).map(changeId), { message: 'm', author: 'A', date: '2026-01-02T03:04:05.000Z' }); };
      const was = (await open('ann').load())!;
      const ready = prepareSave(named(was.project), change(named(was.project), { description: 'new' }), 'A', '2026-01-02T03:04:05.000Z');
      if ('refused' in ready) throw new Error(ready.refused);
      const deep = JSON.parse(nested(LIMITS.depth));
      const saved = (project: typeof ready.project) => open('ann').save(project, was.revision).then(() => 'saved', (e: Error) => e.message);
      expect(await saved({ ...ready.project, history: ready.project.history.map((h, i) => (i ? h : { ...h, q: deep })) })).toBe(`Nothing was written. ${deepText('Something in the commit')}`);
      expect(await saved({ ...was.project, signals: was.project.signals.map((x, i) => (i ? x : { ...x, q: deep })) })).toBe(`Nothing was written. ${deepText('Something in "signals"')} Your edits are still in the workbench.`);
      expect(await s.events(p, 'refused')).toEqual([]);
      expect(await saved(ready.project)).toBe('saved');
    });
  });

  it('names every accepted warning in a release, and is not made of a project where one would be missing', async () => {
    const insert = `insert into icd_workbench.dispositions (project_id, record, copy, position, data) values ($1, $2, $3, 99, $4)`;
    for (const [record, copy] of [['rule/x', 1], ['rule/other', 0]] as const) {
      const { id } = await s.project(releasable());
      expect(await s.attempt('ann', insert, [id, record, copy, JSON.stringify(DECISION)])).toBe(1);
      expect(await govern(id)).toContain(`could not read the row "${record}" of the table dispositions`);
    }
    // One that is there twice as a whole is only odd.
    const { id } = await s.project(releasable());
    for (const copy of [0, 1]) await s.attempt('ann', insert, [id, 'rule/x', copy, JSON.stringify(DECISION)]);
    expect(await govern(id)).toBe('governed');
    // And should one get in by other means, the release says so.
    await s.commit(p, 'ann', 'c1');
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) await s.approve(p, who, role);
    await s.server.sql('alter table icd_workbench.dispositions disable trigger user');
    await s.server.sql(insert, [p, 'rule/x', 1, JSON.stringify(DECISION)]);
    await s.server.sql('alter table icd_workbench.dispositions enable trigger user');
    const now = await s.state(p);
    expect(await s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '1', JSON.stringify({ errors: 0, warnings: 1, decisions: [DECISION] }), 'x')).toEqual({ ok: false, why: 'What the checks found names a warning that nobody accepted.' });
  });

  it('calls a commit, a warning and a right by names that people can see and read', async () => {
    const design = await designNow();
    for (const odd of ['\u202e7r', '7r\n', 'r\u200b7', ' r7']) for (const key of ['rev', 'id']) {
      expect([odd, await send(JSON.stringify(recordOf(design, { [key]: odd })), design)]).toEqual([odd, { ok: false, why: 'The ID and the label of a commit cannot hold characters that cannot be seen.' }]);
    }
    const long = 'x'.repeat(LIMITS.finding + 1);
    expect(await s.call('ann', 'decide', p, long, JSON.stringify({ ...DECISION, finding: long }), 'x')).toEqual({ ok: false, why: 'The name of a warning can have at most 10,000 characters.' });
    expect(await s.call('ann', 'decide', p, long.slice(1), JSON.stringify({ ...DECISION, finding: long.slice(1) }), 'x')).toMatchObject({ ok: true });
    expect(await s.right(p, 'eve', 'review', 'Safety\u200b')).toEqual({ ok: false, why: 'The name of the approval holds a character that cannot be seen.' });
    const before = (await s.events(p, 'right')).length;
    expect(await s.right(p, 'eve', 'release', '', false)).toEqual({ ok: false, why: 'The account does not have this right.' });
    for (const reason of ['\u00a0', ' \u200b\n', '']) {
      expect([reason, (await s.call('manager', 'set_right', p, s.as('eve'), 'edit', '', true, reason)).ok]).toEqual([reason, false]);
      expect([reason, (await s.call('manager', 'set_policy', p, ['Systems'], false, reason)).ok]).toEqual([reason, false]);
      expect([reason, (await s.call('ann', 'decide', p, 'rule/x', JSON.stringify(DECISION), reason)).ok]).toEqual([reason, false]);
    }
    expect(await s.events(p, 'right')).toHaveLength(before);
  });

  it('writes down at most sixty refusals of one account within a minute, and those of the others as before', async () => {
    const flood = `select count(*)::int as n from generate_series(1, 500) x cross join lateral icd_governed.commit($1, x, null, null) a where a ->> 'ok' = 'false'`;
    expect(await s.rows('eve', flood, [p])).toEqual([{ n: 500 }]);
    expect(await s.approve(p, 'ann', 'Systems')).toMatchObject({ ok: false });
    const refused = await s.events(p, 'refused');
    expect(refused.filter((e) => e.login === s.as('eve'))).toHaveLength(60);
    expect(refused.at(-2)!.why).toBe('This account may not edit. (Further refusals of this account within a minute are not written down.)');
    expect(refused.at(-1)).toMatchObject({ login: s.as('ann'), tried: 'approve', why: 'This account may not give this approval.' });
    // It keeps nobody from anything, themselves neither.
    expect(await s.right(p, 'eve', 'edit')).toMatchObject({ ok: true });
    expect(await s.commit(p, 'eve', 'c1')).toMatchObject({ ok: true });
  });

  it('does not say that it did what it does not know', async () => {
    const { revision } = (await open('manager').load())!;
    const before = (await s.state(p)) as object;
    await expect(open('manager').act!({ kind: 'nonsense' } as unknown as GovernedAct, revision)).rejects.toThrow('does not know the action "nonsense"');
    expect(await s.state(p)).toEqual(before);
  });
});
