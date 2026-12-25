// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prepareSave } from '../../src/extension/prepareSave';
import type { Project } from '../../src/model/types';
import { LIMITS } from '../../src/storage/acts';
import { FORM, named } from '../../src/storage/names';
import { EMPTY } from '../../src/storage/repository';
import { changeId } from '../../src/webview/lib/diff';
import { commitChanges, pendingChanges } from '../../src/webview/lib/changes';
import { historyProblems } from '../../src/webview/lib/commits';
import { checksum } from '../../src/webview/lib/sha256';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { codeOf, setting, type Setting, type Who } from './setting';

/** What a second review of the protection found: records nobody could open, a refusal that holds others up, and no limit of size. */

const NOW = '2026-01-02T03:04:05.000Z';
const DECISION = { finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'x', date: '2020-01-01' };

describe.skipIf(!hasReal)('a governed project', () => {
  let s: Setting;
  let p: number;
  let name: string;
  const open = (who: Who, project = name) => checked(postgresRepository(project, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who) }));
  const designNow = async () => (await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]))[0].value as { signals: { id: string; description?: string }[]; devices: object[] };
  const recordOf = (design: unknown, more: object = {}) => ({ id: 'x1', rev: 'x1', format: FORM, message: 'm', changes: [] as object[], design: checksum(design), ...more });
  const send = (record: object, design: unknown) => s.call('ann', 'commit', p, 1, JSON.stringify(record), JSON.stringify(design));

  beforeAll(async () => { s = await setting(); }, 60_000);
  beforeEach(async () => { ({ id: p, name } = await s.governed(releasable())); await s.usualRights(p); });
  afterAll(() => s?.stop());

  describe('is not made of a project with something in it that nobody could read', () => {
    const row = '(project_id, record, position, data) values ($1,';
    const ways: [string, string, string][] = [
      ['a commit with a number beyond all numbers', `insert into icd_workbench.history ${row} 'odd', 99, '{"rev":"r0","message":"x","format":1e400}')`, 'the row "odd" of the table history'],
      ['a commit without a message', `insert into icd_workbench.history ${row} 'odd', 99, '{"rev":"r0"}')`, 'the row "odd" of the table history'],
      ['a commit so far out that none fits before it', `update icd_workbench.history set position = '-Infinity' where project_id = $1`, 'of the table history'],
      ['a release', `insert into icd_workbench.baselines ${row} 'odd', 99, '{"label":"odd","state":"Gone"}')`, 'the row "odd" of the table baselines'],
      ['a release of the present form without a design in it', `insert into icd_workbench.baselines ${row} 'odd', 99, '{"label":"odd","state":"Superseded","format":4,"snapshot":{}}')`, 'the row "odd" of the table baselines'],
      ['a release with a number beyond all numbers', `insert into icd_workbench.baselines ${row} 'odd', 99, '{"label":"odd","state":"Superseded","more":1e400}')`, 'the row "odd" of the table baselines'],
      ['a release that its row calls something else', `insert into icd_workbench.baselines ${row} 'odd', 99, '{"label":"9.9","state":"Superseded"}')`, 'the row "odd" of the table baselines'],
      ['an approval', `insert into icd_workbench.approval_records ${row} 'odd', 99, '{"role":"Systems"}')`, 'the row "odd" of the table approval_records'],
      ['an accepted warning', `insert into icd_workbench.dispositions ${row} 'odd', 99, '{"finding":7}')`, 'the row "odd" of the table dispositions'],
      ['something in the working copy', `insert into icd_workbench.signals ${row} 'odd', 99, '{"id":"odd"}')`, 'the row "odd" of the table signals'],
      ['a part', `update icd_workbench.project_parts set value = '7' where project_id = $1 and name = 'nextRelease'`, 'the part "nextRelease"'],
      ['a target', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'odd', '{"id":"odd"}')`, 'the row "odd" of the table integration_records'],
      ['an LRU that is there twice', `insert into icd_workbench.devices select project_id, record, copy + 1, position + 0.5, data from icd_workbench.devices where project_id = $1 order by position limit 1`, 'which is there twice'],
    ];
    it.each(ways)('%s', async (_what, sql, says) => {
      const { id } = await s.project(releasable());
      expect(await s.attempt('ann', sql, [id])).toBeGreaterThan(0);
      const why = await s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, s.as('manager')]).then(() => 'governed', (e: Error) => e.message);
      expect(why).toContain('ICD Workbench could not read');
      expect(why).toContain(says);
      expect(why).toContain('Nothing was changed.');
      expect(await s.server.sql('select format from icd_workbench.projects where id = $1', [id])).toEqual([{ format: 4 }]);
    });

    it('and is made of one that holds a release from before format 4', async () => {
      const old = { label: '1.0', state: 'Superseded', date: '2020-01-01' };
      const { id, name: other } = await s.project(releasable());
      await s.server.sql(`insert into icd_workbench.baselines (project_id, record, position, data) values ($1, '1.0', 99, $2)`, [id, JSON.stringify(old)]);
      await s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, s.as('manager')]);
      expect((await open('manager', other).load())!.project.baselines.at(-1)).toMatchObject(old);
    });
  });

  it('is held up by nobody who was refused, also not until their transaction ends', async () => {
    const design = await designNow();
    const asks: [Who, string, ...unknown[]][] = [
      ['eve', 'commit', p, 1, JSON.stringify(recordOf(design)), JSON.stringify(design)], ['eve', 'approve', p, 1, 'x', 1, 1, 'Systems'], ['eve', 'revoke_approval', p, 1, 'x'], ['eve', 'release', p, 1, 'x', 1, '1', '{"errors":0,"warnings":0}', 'x'],
      ['eve', 'decide', p, 'x', null, 'x'], ['eve', 'set_policy', p, ['x'], true, 'x'], ['eve', 'set_right', p, s.as('eve'), 'edit', '', true, 'x'],
      // And whoever has the right, and is refused for something else.
      ['ann', 'commit', p, 7, JSON.stringify(recordOf(design)), JSON.stringify(design)], ['rita', 'approve', p, 7, 'x', 1, 1, 'Systems'], ['max', 'release', p, 7, 'x', 1, '1', '{"errors":0,"warnings":0}', 'x'],
    ];
    for (const [who, f, ...values] of asks) {
      await s.at[who].query('begin');
      try {
        expect([f, await s.call(who, f, ...values)]).toEqual([f, { ok: false, why: expect.any(String) }]);
        await s.at.manager.query(`set lock_timeout = '1s'`);
        expect([f, await codeOf(s.at.manager.query(`select icd_governed.set_right($1, $2, 'read', '', false, 'x')`, [p, s.as('eve')]))]).toEqual([f, 'done']);
        expect([f, await codeOf(s.at.bob.query(`update icd_workbench.signals set data = data where project_id = $1`, [p]))]).toEqual([f, 'done']);
      } finally { await s.at[who].query('commit'); await s.at.manager.query('reset lock_timeout'); }
      expect((await s.right(p, 'eve', 'read')).ok).toBe(true);
    }
    // Each is written down all the same, once.
    expect((await s.events(p, 'refused')).map((e) => [e.login, e.tried])).toEqual(asks.map(([who, f]) => [s.as(who), { revoke_approval: 'revoke', set_policy: 'policy', set_right: 'right' }[f] ?? f]));
    expect(await s.rows('manager', 'select icd_governed.verify($1)', [p])).toEqual([]);
    for (const sql of [`update icd_governed.refused set why = 'x'`, 'delete from icd_governed.refused', `insert into icd_governed.refused (project_id, at, login, login_id, tried, why) values (${p}, 'x', 'x', 1, 'x', 'x')`]) expect([sql, await codeOf(s.at.ann.query(sql))]).toEqual([sql, '42501']);
    expect(await codeOf(s.server.sql('delete from icd_governed.refused'))).toBe('42501');
  });

  it('goes by the right as it is once it has the project', async () => {
    const design = await designNow();
    const admin = await s.server.connect();
    try {
      await admin.query('begin; select from icd_workbench.projects for update');
      await admin.query(`delete from icd_governed.rights where project_id = $1 and login = $2`, [p, s.as('ann')]);
      const answer = send(recordOf(design), design);
      await new Promise((r) => { setTimeout(r, 200); });
      await admin.query('commit');
      expect((await answer).ok).toBe(false);
    } finally { admin.close(); }
    expect(await s.events(p, 'commit')).toEqual([]);
  });

  it('takes no LRU twice into the working copy', async () => {
    const ways = [
      `insert into icd_workbench.devices (project_id, record, copy, position, data) select project_id, record, copy + 1, position + 0.5, data from icd_workbench.devices where project_id = $1 order by position limit 1`,
      `insert into icd_workbench.devices (project_id, record, position, data) select project_id, 'other', position + 0.5, data from icd_workbench.devices where project_id = $1 order by position limit 1`,
      `update icd_workbench.devices set data = (select data from icd_workbench.devices where project_id = $1 order by position limit 1) where project_id = $1`,
    ];
    for (const sql of ways) expect(await s.at.ann.query(sql, [p]).then(() => 'taken', (e: Error) => e.message)).toContain('twice');
    expect(await open('eve').load()).toBeTruthy();
  });

  it('opens with an LRU twice in the committed design, which the commit then holds for good', async () => {
    const design = await designNow();
    const odd = { ...design, devices: [...design.devices, design.devices[0]] };
    expect(await send(recordOf(odd, { changes: [{ path: ['devices'] }] }), odd)).toMatchObject({ ok: true });
    expect((await open('eve').load())!.project.committed.devices).toHaveLength(odd.devices.length);
  });

  it('takes nothing for good that is longer than anybody writes', async () => {
    const design = await designNow();
    const long = (n: number) => 'x'.repeat(n);
    expect(await send(recordOf(design, { message: long(LIMITS.message + 1) }), design)).toEqual({ ok: false, why: 'The message of a commit can have at most 100,000 characters.' });
    expect(await send(recordOf(design, { rev: long(LIMITS.name + 1) }), design)).toEqual({ ok: false, why: 'The ID and the label of a commit can have at most 200 characters.' });
    expect(await send(recordOf(design, { more: long(60_000_000) }), design)).toEqual({ ok: false, why: 'The commit says far more about its changes than the design holds.' });
    expect(await s.call('ann', 'decide', p, 'rule/x', JSON.stringify(DECISION), long(LIMITS.reason + 1))).toEqual({ ok: false, why: 'A reason can have at most 10,000 characters.' });
    expect(await s.call('ann', 'decide', p, 'rule/x', JSON.stringify({ ...DECISION, evidence: long(LIMITS.record) }), 'x')).toMatchObject({ ok: false, why: expect.stringContaining('longer than') });
    expect(await s.call('manager', 'set_policy', p, ['Systems'], false, long(LIMITS.reason + 1))).toEqual({ ok: false, why: 'A reason can have at most 10,000 characters.' });
    expect((await s.call('manager', 'set_policy', p, [long(LIMITS.name + 1)], false, 'x')).ok).toBe(false);
    expect((await s.call('manager', 'set_policy', p, Array.from({ length: LIMITS.roles + 1 }, (_, i) => `A${i}`), false, 'x')).ok).toBe(false);
    expect((await s.call('manager', 'set_right', p, s.as('eve'), 'edit', '', true, long(LIMITS.reason + 1))).ok).toBe(false);
    // What is as long as it can be is taken.
    expect(await send(recordOf(design, { message: long(LIMITS.message) }), design)).toMatchObject({ ok: true });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(p, who, role)).toMatchObject({ ok: true });
    expect(await s.release(p, 'max', long(LIMITS.name + 1))).toEqual({ ok: false, why: 'The label of a release can have at most 200 characters.' });
    const now = await s.state(p);
    for (const [found, by] of [[JSON.stringify({ errors: 0, warnings: 0, more: long(LIMITS.record) }), 'x'], ['{"errors":0,"warnings":0}', long(LIMITS.name + 1)]]) expect(await s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '1', found, by)).toMatchObject({ ok: false, why: expect.stringContaining('longer than') });
    const event = (await s.events(p, 'approve'))[0].number;
    expect((await s.call('rita', 'revoke_approval', p, event, long(LIMITS.reason + 1))).ok).toBe(false);
    expect(await s.release(p, 'max', long(LIMITS.name))).toMatchObject({ ok: true });
  }, 60_000);

  it('says in the workbench what is too long before it is sent, and an ordinary project goes on taking it', async () => {
    const message = 'x'.repeat(LIMITS.message + 1);
    const change = (q: Project): Project => { const edited = { ...q, signals: q.signals.map((x, i) => (i ? x : { ...x, description: 'long' })) }; return commitChanges(edited, pendingChanges(edited).map(changeId), { message, author: 'A', date: NOW }); };
    const was = (await open('ann').load())!;
    const ready = prepareSave(named(was.project), change(named(was.project)), 'A', NOW);
    if ('refused' in ready) throw new Error(ready.refused);
    const why = await open('ann').save(ready.project, was.revision).then(() => 'saved', (e: Error) => e.message);
    expect(why).toBe('Nothing was written. The message of a commit can have at most 100,000 characters, and this one has 100,001. Shorten it.');
    expect(await s.events(p, 'refused')).toEqual([]);
    const free = open('ann', 'an ordinary one');
    await free.save(change(releasable()), EMPTY);
    expect((await free.load())!.project.history[0].message).toHaveLength(message.length);
  });

  describe('a commit whose list of changes is not what it changed', () => {
    const changed = (design: Awaited<ReturnType<typeof designNow>>) => ({ ...design, signals: design.signals.map((x, i) => (i < 2 ? { ...x, description: `new ${i}` } : x)) });
    const list = (design: Awaited<ReturnType<typeof designNow>>) => [0, 1].map((i) => ({ path: ['signals', design.signals[i].id, 'description'], before: design.signals[i].description, after: `new ${i}` }));
    const problems = async () => historyProblems((await open('eve').load())!.project as Project);

    it('is refused when it says nothing', async () => {
      const design = await designNow();
      const next = changed(design);
      const { changes: _none, ...silent } = recordOf(next);
      for (const record of [silent, recordOf(next)]) expect(await send(record, next)).toEqual({ ok: false, why: 'The commit does not say what it changed.' });
    });

    it.each<[string, (all: ReturnType<typeof list>) => object[]]>([
      ['leaves one out', ([a]) => [a]], ['says another value than there is', ([a, b]) => [a, { ...b, after: 'harmless' }]], ['says another value than there was', ([a, b]) => [a, { ...b, before: 'harmless' }]],
      ['is right', (all) => all],
    ])('is warned of when it %s', async (what, make) => {
      const design = await designNow();
      // One that is right first, as the checksum of the design before is in the commit before.
      const first = { ...design, signals: design.signals.map((x, i) => (i === 2 ? { ...x, description: 'first' } : x)) };
      expect(await send(recordOf(first, { id: 'x0', rev: 'x0', changes: [{ path: ['signals', design.signals[2].id, 'description'], before: design.signals[2].description, after: 'first' }] }), first)).toMatchObject({ ok: true });
      const next = changed(first);
      expect(await s.call('ann', 'commit', p, 2, JSON.stringify(recordOf(next, { changes: make(list(first)) })), JSON.stringify(next))).toMatchObject({ ok: true });
      if (what === 'is right') expect(await problems()).toEqual([]);
      else expect((await problems()).length).toBeGreaterThan(0);
    });
  });
});
