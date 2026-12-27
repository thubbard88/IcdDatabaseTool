// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FORM } from '../../src/core/stored/names';
import { connect } from '../../src/storage/postgresDriver';
import { protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { TABLES } from '../../src/storage/postgresTables';
import { checksum } from '../../src/core/sha256';
import { hasReal } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { codeOf, setting, type Setting, type Who } from './setting';

/** Ways past the rules that a review found, and their relatives. Each was open once. */

const DECISION = { finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'x', date: '2020-01-01' };
const FOUND = '{"errors":0,"warnings":0}';

describe.skipIf(!hasReal)('a governed project', () => {
  let s: Setting;
  let p: number;
  let name: string;
  const as = (x: string) => s.as(x);
  const designNow = async () => (await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]))[0].value as { signals: object[] };
  const recordOf = (design: unknown, more: object = {}) => ({ id: 'x1', rev: 'x1', format: FORM, message: 'm', changes: [], design: checksum(design), ...more });
  const touch = (who: Who, project = p) => s.attempt(who, `update icd_workbench.signals set data = data where project_id = $1 and position = (select min(position) from icd_workbench.signals where project_id = $1)`, [project]);
  const verify = async () => (await s.rows('manager', 'select icd_governed.verify($1) as x', [p])).map((r) => r.x as string);
  const verifyAll = async (project: number) => (await s.rows('manager', 'select icd_governed.verify($1) as x', [project])).map((r) => r.x as string);
  const released = async (label: string) => { for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(p, who, role)).toMatchObject({ ok: true }); expect(await s.release(p, 'max', label)).toMatchObject({ ok: true }); };
  const alter = async (sql: string, values: unknown[]) => { const c = await s.server.connect(); try { await c.query('begin; set local session_replication_role = replica'); await c.query(sql, values); await c.query('commit'); } finally { c.close(); } };
  const loads = async (who: Who = 'eve') => !!(await checked(postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: as(who) })).load());
  const OWN = { ok: false, why: 'Nobody approves their own work in this project.' };

  beforeAll(async () => { s = await setting(); }, 60_000);
  beforeEach(async () => { ({ id: p, name } = await s.governed(releasable())); await s.usualRights(p); });
  afterAll(() => s?.stop());

  describe('knows the authors', () => {
    beforeEach(async () => { await s.right(p, 'ann', 'review', 'Systems'); });

    it('of edits that a commit left out, also after a release of that commit', async () => {
      expect(await touch('ann')).toBe(1);
      await s.commit(p, 'bob', 'c1');
      await released('1');
      await s.commit(p, 'bob', 'c2');
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(OWN);
      expect((await s.events(p, 'commit')).map((e) => e.authors.map((a: { login: string }) => a.login).sort())).toEqual([[as('ann'), as('bob')], [as('ann'), as('bob')]]);
    });

    it('who only removed something', async () => {
      expect(await s.attempt('ann', `delete from icd_workbench.signals where project_id = $1 and position = (select max(position) from icd_workbench.signals where project_id = $1)`, [p])).toBe(1);
      await s.commit(p, 'bob', 'c1');
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(OWN);
    });

    it('and forgets them once a commit holds all there is and is released', async () => {
      await touch('ann');
      // What is committed is what is in the working copy.
      expect(await s.call('bob', 'commit', p, 1, JSON.stringify(recordOf(await designNow())), JSON.stringify(await designNow()))).toMatchObject({ ok: true });
      expect(await s.server.sql('select from icd_governed.contributors where project_id = $1', [p])).toEqual([]);
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(OWN);
      await released('1');
      await s.commit(p, 'bob', 'c2');
      expect(await s.approve(p, 'ann', 'Systems')).toMatchObject({ ok: true });
    });

    it('of an edit that is under way while another person commits', async () => {
      const design = await designNow();
      await touch('ann');
      await s.at.ann.query('begin');
      await touch('ann');
      let done = false;
      const commit = s.call('bob', 'commit', p, 1, JSON.stringify(recordOf(design)), JSON.stringify(design)).finally(() => { done = true; });
      await new Promise((r) => { setTimeout(r, 300); });
      expect(done).toBe(false);
      await s.at.ann.query('commit');
      expect(await commit).toMatchObject({ ok: true });
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(OWN);
    });

    it('when the commit has an older view of the project than the edit', async () => {
      const design = await designNow();
      await touch('ann');
      await s.at.bob.query('begin isolation level repeatable read; select from icd_workbench.meta');
      await touch('ann');
      const answer = await codeOf(s.call('bob', 'commit', p, 1, JSON.stringify(recordOf(design)), JSON.stringify(design)));
      await s.at.bob.query('rollback');
      expect(answer).toBe('40001');
      // And the other way round.
      await s.at.ann.query('begin isolation level repeatable read; select from icd_workbench.meta');
      expect(await s.call('bob', 'commit', p, 1, JSON.stringify(recordOf(design)), JSON.stringify(design))).toMatchObject({ ok: true });
      expect(await codeOf(touch('ann'))).toBe('40001');
      await s.at.ann.query('rollback');
    });

    it('by their names too, when the account was made anew', async () => {
      await s.commit(p, 'ann', 'c1');
      const [{ id }] = await s.server.sql('select oid::bigint::int as id from pg_roles where rolname = $1', [as('ann')]);
      expect((await s.events(p, 'commit'))[0].authors).toEqual([{ login: as('ann'), loginId: id }]);
      await s.server.sql(`alter role ${as('ann')} rename to ${as('was_ann')}`);
      let c: Connection | undefined;
      try {
        await s.server.sql(`create role ${as('ann')} login password 'anew' in role ${as('icd_readers')}`);
        // The rights of the account before do not count, and stand in the way until they are taken away.
        for (const [what, role] of [['edit', ''], ['review', 'Systems']]) expect(await s.right(p, 'ann', what, role, false)).toMatchObject({ ok: true });
        expect(await s.right(p, 'ann', 'review', 'Safety')).toMatchObject({ ok: true });
        c = await connect(s.server.at('', as('ann')), 'anew', { encryption: 'auto' });
        const now = await s.state(p);
        expect((await c.query(`select icd_governed.approve($1, $2, $3, $4, $5, 'Safety') as a`, [p, now.commit_no, now.checksum, now.policy_no, now.decisions_no])).rows[0].a).toMatchObject({ ok: false, why: expect.stringContaining(`It is not known who ${as('ann')} with the number ${id} is here`) });
        // The administrator says whose account it is. Somebody else who is named later is one more.
        const is = (name: string) => s.server.sql('select icd_governed.confirm($1, $2)', [JSON.stringify([{ name: as('ann'), number: id, is: name }]), 'made anew']);
        await is(as('ann'));
        expect((await c.query(`select icd_governed.approve($1, $2, $3, $4, $5, 'Safety') as a`, [p, now.commit_no, now.checksum, now.policy_no, now.decisions_no])).rows[0].a).toEqual(OWN);
        await is(as('was_ann'));
        expect((await c.query(`select icd_governed.approve($1, $2, $3, $4, $5, 'Safety') as a`, [p, now.commit_no, now.checksum, now.policy_no, now.decisions_no])).rows[0].a).toEqual(OWN);
        // The old one under its new name is still who it was.
        expect(await s.right(p, 'was_ann' as Who, 'review', 'Safety')).toMatchObject({ ok: true });
        expect((await s.rows('ann', `select icd_governed.approve($1, $2, $3, $4, $5, 'Safety') as a`, [p, now.commit_no, now.checksum, now.policy_no, now.decisions_no]))[0].a).toEqual(OWN);
      } finally {
        c?.close();
        await s.server.sql(`drop role if exists ${as('ann')}`);
        await s.server.sql(`alter role ${as('was_ann')} rename to ${as('ann')}`);
      }
    });
  });

  describe('is not changed from a transaction that began before it was governed', () => {
    const row = `(project_id, record, position, data) values ($1, 'forged', -99, '{}')`;
    const ways: [string, string][] = [
      ['a commit changed', `update icd_workbench.history set data = data where project_id = $1`], ['a commit removed', `delete from icd_workbench.history where project_id = $1`],
      ...['history', 'baselines', 'approval_records', 'dispositions'].map((t): [string, string] => [`a record added to ${t}`, `insert into icd_workbench.${t} ${row}`]),
      ['the committed design', `update icd_workbench.project_parts set value = '[]' where project_id = $1 and name = 'committed'`],
      ['where the releases are', `update icd_workbench.project_parts set kind = 'value', value = '[]' where project_id = $1 and name = 'baselines'`],
      ['the needed approvals', `delete from icd_workbench.project_parts where project_id = $1 and name = 'approvals'`],
      ['an edit', `update icd_workbench.signals set data = data where project_id = $1`], ['a mark', `insert into icd_workbench.last_changed ${row}`],
      ['a target', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'x', '{}')`],
      ['its name', `update icd_workbench.projects set name = 'mine' where id = $1`], ['all of it removed', `delete from icd_workbench.projects where id = $1`],
    ];
    it.each(ways)('%s', async (_what, sql) => {
      const { id } = await s.project(releasable());
      await s.at.ann.query('begin isolation level repeatable read; select from icd_workbench.meta');
      try {
        await s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, as('manager')]);
        expect(['40001', '23503', '42501']).toContain(await codeOf(s.at.ann.query(sql, [id])));
      } finally { await s.at.ann.query('rollback'); }
      expect(await verifyAll(id)).toEqual([]);
    });

    // The rules for rows go by what was so when the statement began, and it goes on once the project is governed.
    it.each(ways.flatMap(([what, sql]) => [[what, 'without', sql], [what, 'with', sql]]))('%s, by a statement that began before, %s the right to edit', async (what, right, sql) => {
      const { id } = await s.project(releasable());
      const admin = await s.server.connect();
      try {
        await admin.query('begin');
        await admin.query(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, as('manager')]);
        if (right === 'with') await admin.query(`insert into icd_governed.rights select $1, rolname, oid, 'edit', '' from pg_roles where rolname = $2`, [id, as('ann')]);
        const write = codeOf(s.at.ann.query(sql, [id]));
        await new Promise((r) => { setTimeout(r, 60); });
        await admin.query('commit');
        const code = await write;
        if (right === 'with' && what === 'an edit') expect(code).toBe('done');
        else expect([what, code !== 'done' || what === 'the needed approvals']).toEqual([what, true]);
      } finally { admin.close(); }
      expect(await verifyAll(id)).toEqual([]);
    });

    it('and waits for what is under way', async () => {
      const { id } = await s.project(releasable());
      await s.at.ann.query('begin');
      await s.at.ann.query(`update icd_workbench.history set data = data where project_id = $1`, [id]);
      let done = false;
      const govern = s.server.sql(`select icd_governed.govern($1, $2, '{Systems}', false, 'test')`, [id, as('manager')]).finally(() => { done = true; });
      await new Promise((r) => { setTimeout(r, 300); });
      expect(done).toBe(false);
      await s.at.ann.query('commit');
      await govern;
      expect(await verifyAll(id)).toEqual([]);
      const c = await s.server.connect();
      try { expect(await c.query('begin isolation level repeatable read').then(() => c.query(`select icd_governed.govern($1, $2, '{Systems}', false, 'x')`, [id, as('manager')])).catch((e: Error) => e.message)).toContain('read committed'); } finally { c.close(); }
    });

    it('nor by a right that was taken away since', async () => {
      await s.at.ann.query('begin isolation level repeatable read; select from icd_workbench.meta');
      await s.right(p, 'ann', 'edit', '', false);
      expect(await codeOf(s.at.ann.query('update icd_workbench.signals set data = data where project_id = $1', [p]))).toBe('40001');
      await s.at.ann.query('rollback');
    });
  });

  it('takes nothing that would keep everybody from opening it', async () => {
    const design = await designNow();
    const send = (record: string, content = JSON.stringify(design)) => s.call('ann', 'commit', p, 1, record, content);
    const { changes: _none, ...record } = recordOf(design);
    const text = JSON.stringify(record);
    for (const more of ['"format":1e400', '"format":99', '"changes":[{"path":["a"],"before":1e400}]', '"id":"x2"', '"changes":[null]', '"parents":[null]']) expect([more, (await send(text.replace(/}$/, `,${more}}`))).ok]).toEqual([more, false]);
    for (const signals of [[null], [{}], [{ ...design.signals[0], type: 'text' }], [{ ...design.signals[0], id: '' }]]) {
      const odd = { ...design, signals };
      expect([signals, await send(JSON.stringify(recordOf(odd)), JSON.stringify(odd))]).toEqual([signals, { ok: false, why: 'There is no design to commit.' }]);
    }
    const { signals: _signals, ...less } = design;
    expect(await send(JSON.stringify(recordOf(less)), JSON.stringify(less))).toMatchObject({ ok: false });
    expect(await s.call('ann', 'decide', p, 'rule/x', JSON.stringify(DECISION).replace(/}$/, ',"more":1e400}'), 'why')).toMatchObject({ ok: false });
    await s.commit(p, 'bob', 'c1');
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) await s.approve(p, who, role);
    const now = await s.state(p);
    for (const found of ['{"errors":1e400,"warnings":0}', '{"errors":0,"warnings":0,"accepted":1e400}', '{"errors":0,"warnings":0,"decisions":[null]}', '{"errors":0,"errors":1,"warnings":0}']) {
      expect([found, (await s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '1', found, 'test')).ok]).toEqual([found, false]);
    }
    // The working copy too, with SQL of one's own.
    const ways: [string, string][] = [
      ['form', 'update icd_workbench.projects set format = 1999 where id = $1'], ['form', 'update icd_workbench.projects set format = 1003 where id = $1'],
      ['a record', `update icd_workbench.signals set data = 'null' where project_id = $1`], ['a record', `insert into icd_workbench.buses (project_id, record, position, data) values ($1, 'x', 1, '{"id":"x"}')`],
      ['a revision', `insert into icd_workbench.definition_revisions (project_id, record, position, data) values ($1, 'x', 1, '{"of":"x"}')`], ['a mark', `insert into icd_workbench.last_changed (project_id, record, position, data) values ($1, 'x', 1, '{"by":7,"at":""}')`],
      ['a part', `update icd_workbench.project_parts set value = '7' where project_id = $1 and name = 'nextRelease'`], ['a part', `delete from icd_workbench.project_parts where project_id = $1 and name = 'signals'`],
      ['a part', `update icd_workbench.project_parts set kind = 'map' where project_id = $1 and name = 'signals'`], ['a part', `insert into icd_workbench.project_parts (project_id, name, kind) values ($1, 'nowhere', 'list')`],
      ['a target', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'x', '{"id":"x"}')`], ['a newer form of targets', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'format', 'integration', '{"format":99}')`],
    ];
    for (const [what, sql] of ways) expect([what, sql, await codeOf(s.at.ann.query(sql, [p]))]).toEqual([what, sql, what === 'form' ? '42501' : '22023']);
    expect(await s.at.ann.query(`delete from icd_workbench.project_parts where project_id = $1 and name = 'signals'`, [p]).catch((e: Error) => e.message)).toContain('without its part signals');
    expect(await s.attempt('ann', 'update icd_workbench.projects set format = 1005 where id = $1', [p])).toBe(1);
    expect(await codeOf(s.at.ann.query('update icd_workbench.projects set format = 1004 where id = $1', [p]))).toBe('42501');
    expect(await loads()).toBe(true);
  });

  it('records a commit, a decision and what the checks found with the account, whatever name and time came with them', async () => {
    const design = await designNow();
    const since = Date.now() - 5000;
    expect(await s.call('ann', 'commit', p, 1, JSON.stringify(recordOf(design, { author: 'Rita', date: '2020-01-01T00:00:00Z', request: 'CR-1' })), JSON.stringify(design))).toMatchObject({ ok: true });
    expect(await s.call('ann', 'decide', p, 'rule/x', JSON.stringify({ ...DECISION, reviewer: 'Rita' }), 'is meant so')).toMatchObject({ ok: true });
    const [commit] = await s.rows('eve', `select data, author, date from icd_workbench.history where project_id = $1 and record = 'x1'`, [p]);
    const [decision] = await s.rows('eve', 'select data, reviewer, date from icd_workbench.dispositions where project_id = $1', [p]);
    expect([commit.author, decision.reviewer, (commit.data as { request: string }).request]).toEqual([as('ann'), as('ann'), 'CR-1']);
    for (const { date } of [commit, decision]) expect(Date.parse(date as string)).toBeGreaterThan(since);
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) await s.approve(p, who, role);
    const now = await s.state(p);
    const release = (label: string, decisions: object[]) => s.call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, label, JSON.stringify({ errors: 0, warnings: 1, accepted: 1, decisions }), 'test');
    expect(await release('1', [{ ...DECISION, finding: 'rule/y' }])).toMatchObject({ ok: false, why: expect.stringContaining('nobody accepted') });
    expect(await release('1', [{ ...DECISION, reviewer: 'Rita', reason: 'Rita said so' }])).toMatchObject({ ok: true });
    const [{ data }] = await s.rows('eve', `select data from icd_workbench.baselines where project_id = $1 and record = '1'`, [p]);
    expect((data as { validation: object }).validation).toEqual({ errors: 0, warnings: 1, accepted: 1, decisions: [decision.data] });
    expect(await verify()).toEqual([]);
    expect(await loads()).toBe(true);
  });

  it('tells labels apart only where people can', async () => {
    await s.commit(p, 'ann', 'c1');
    await released('2.4 b');
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) await s.approve(p, who, role);
    for (const label of ['2.4 b', ' 2.4 b ', '2.4 B', '2.4  b', '２.４ b']) expect([label, await s.release(p, 'max', label)]).toEqual([label, { ok: false, why: 'This label was used before.' }]);
    for (const label of ['2.4 b\u00a0', '2.4 b\u200b', '2.4\u2009b', '\ufeff2.4 b', '2.4\u00ad b', '2.4 b\u202e', '2.4 b\u{e0041}', '2.4\tb', '\u3164']) expect([JSON.stringify(label), await s.release(p, 'max', label)]).toEqual([JSON.stringify(label), { ok: false, why: expect.stringContaining('cannot be seen') }]);
    // A setting of the session that changes what a backslash means.
    await s.at.max.query('set standard_conforming_strings = off');
    try { expect((await s.release(p, 'max', '2.4 b\u200b')).ok).toBe(false); } finally { await s.at.max.query('reset standard_conforming_strings'); }
    // Nor two approvals that look like one, or one that is nothing to look at.
    for (const roles of [['Safety', 'Safety\u200b'], ['Safety', 'safety'], ['\u200b'], ['Safety', 'Safety'], [null]]) expect((await s.call('manager', 'set_policy', p, roles, false, 'why')).ok).toBe(false);
    expect(await s.release(p, 'max', 'Größe 2')).toMatchObject({ ok: true });
  });

  it('is neither held up nor written to by an account without a right in it', async () => {
    const { id } = await s.governed();
    const before = await s.state(id);
    await s.at.eve.query('begin');
    try {
      for (const [f, ...values] of [['commit', id, 1, null, null], ['approve', id, 1, '', 1, 1, 'Systems'], ['release', id, 1, '', 1, 'x', FOUND, 'x'], ['decide', id, 'x', null, 'x'], ['revoke_approval', id, 1, 'x'],
        ['set_policy', id, ['x'], true, 'x'], ['set_right', id, as('eve'), 'edit', '', true, 'x']] as [string, ...unknown[]][]) expect([f, await s.call('eve', f, ...values)]).toEqual([f, { ok: false, why: 'There is no such project for this account.' }]);
      await s.at.manager.query(`set lock_timeout = '2s'`);
      expect(await s.call('manager', 'set_policy', id, ['Systems'], false, 'x')).toMatchObject({ ok: true });
    } finally { await s.at.eve.query('commit'); await s.at.manager.query('reset lock_timeout'); }
    expect(await s.events(id, 'refused')).toEqual([]);
    expect((await s.state(id)).policy_no).toBe(before.policy_no + 1);
  });

  it('keeps a project manager who can sign in', async () => {
    const leave = () => s.call('manager', 'set_right', p, as('manager'), 'manage', '', false, 'leaving');
    await s.right(p, 'bob', 'manage');
    for (const [spoil, mend] of [['nologin', 'login'], [`valid until '2020-01-01'`, `valid until 'infinity'`], ['createrole', 'nocreaterole'], [`rename to ${as('bobx')}`, '']]) {
      await s.server.sql(`alter role ${as('bob')} ${spoil}`);
      try { expect([spoil, await leave()]).toEqual([spoil, { ok: false, why: expect.stringContaining('needs a project manager') }]); } finally { await s.server.sql(mend ? `alter role ${as('bob')} ${mend}` : `alter role ${as('bobx')} rename to ${as('bob')}`); }
    }
    expect(await leave()).toMatchObject({ ok: true });
  });

  it('lets a manager revoke any approval, a reviewer only their own, and nobody without a reason', async () => {
    await s.right(p, 'bob', 'review', 'Systems');
    await s.right(p, 'max', 'review', 'Systems');
    await s.commit(p, 'ann', 'c1');
    await s.approve(p, 'rita', 'Systems');
    const event = (await s.events(p, 'approve'))[0].number;
    for (const who of ['bob', 'max', 'rolf'] as Who[]) expect([who, await s.call(who, 'revoke_approval', p, event, 'why')]).toEqual([who, { ok: false, why: 'This account may not revoke this approval.' }]);
    for (const reason of [null, '', '  ']) expect(await s.call('rita', 'revoke_approval', p, event, reason)).toEqual({ ok: false, why: 'Give a reason.' });
    expect(await s.call('manager', 'revoke_approval', p, event, 'why')).toMatchObject({ ok: true });
  });

  it('shows whoever accepts a warning and approves as both', async () => {
    await s.right(p, 'ann', 'review', 'Systems');
    await s.commit(p, 'bob', 'c1');
    expect(await s.call('ann', 'decide', p, 'rule/x', JSON.stringify(DECISION), 'is meant so')).toMatchObject({ ok: true });
    expect(await s.approve(p, 'ann', 'Systems')).toMatchObject({ ok: true });
    expect([(await s.events(p, 'decide'))[0].login, (await s.events(p, 'approve'))[0].login]).toEqual([as('ann'), as('ann')]);
  });

  it('shows what was changed around the events', async () => {
    await s.commit(p, 'ann', 'c1');
    await s.call('ann', 'decide', p, 'rule/x', JSON.stringify(DECISION), 'is meant so');
    await released('1');
    expect(await verify()).toEqual([]);
    const ways: [string, string, string][] = [
      ['history added was added without an event.', `insert into icd_workbench.history (project_id, record, position, data) values ($1, 'added', -9, '{}')`, `delete from icd_workbench.history where project_id = $1 and record = 'added'`],
      ['dispositions added was added without an event.', `insert into icd_workbench.dispositions (project_id, record, position, data) values ($1, 'added', -9, '{}')`, `delete from icd_workbench.dispositions where project_id = $1 and record = 'added'`],
      ['dispositions rule/x was changed or removed.', `update icd_workbench.dispositions set data = replace(data::text, 'meant', 'Meant')::json where project_id = $1`, `update icd_workbench.dispositions set data = replace(data::text, 'Meant', 'meant')::json where project_id = $1`],
      ['The part baselines does not lead to its records.', `update icd_workbench.project_parts set kind = 'value', value = '[]' where project_id = $1 and name = 'baselines'`, `update icd_workbench.project_parts set kind = 'list', value = null where project_id = $1 and name = 'baselines'`],
      ['The part history does not lead to its records.', `delete from icd_workbench.project_parts where project_id = $1 and name = 'history'`, `insert into icd_workbench.project_parts (project_id, name, kind) values ($1, 'history', 'list')`],
      ['What the project shows as its rules are not the ones that hold.', `update icd_workbench.project_parts set value = '["Systems"]' where project_id = $1 and name = 'approvals'`, `update icd_workbench.project_parts set value = '["Systems","Safety"]' where project_id = $1 and name = 'approvals'`],
      ['The release the project says it is based on is not the last one.', `update icd_workbench.project_parts set value = '"0"' where project_id = $1 and name = 'baseline'`, `update icd_workbench.project_parts set value = '"1"' where project_id = $1 and name = 'baseline'`],
      ['The rules are not the ones that were last set.', 'update icd_governed.projects set self_approval = true where project_id = $1', 'update icd_governed.projects set self_approval = false where project_id = $1'],
    ];
    for (const [says, sql, back] of ways) {
      await alter(sql, [p]);
      expect(await verify()).toEqual([says]);
      await alter(back, [p]);
      expect(await verify()).toEqual([]);
    }
    await alter('delete from icd_governed.events where project_id = $1 and number = (select max(number) from icd_governed.events where project_id = $1)', [p]);
    expect(await verify()).toContain('The last event is missing.');
  });

  it('holds with each barrier around names alone: written in full, and a path that is fixed', async () => {
    const functions = await s.server.sql(`select proname::text as name, proconfig from pg_proc where pronamespace = 'icd_governed'::regnamespace`);
    // These three are called for each value or row. Only functions with a path of their own call them, and all names in them are written in full.
    expect(functions.filter((f) => !((f.proconfig ?? []) as string[]).includes('search_path=pg_catalog, pg_temp')).map((f) => f.name).sort()).toEqual(['canonical', 'fits', 'mark']);
    const open = await setting({ change: (sql) => { const without = sql.replaceAll(' set search_path = pg_catalog, pg_temp', ''); expect(without).not.toBe(sql); return without; } });
    try {
      const { id } = await open.governed();
      await open.usualRights(id);
      await open.right(id, 'ann', 'review', 'Systems');
      // Ann passes for Bob in every catalog that is looked at.
      await open.at.ann.query(`create temp view pg_roles as select case when rolname = '${open.as('ann')}' then (select oid from pg_catalog.pg_roles where rolname = '${open.as('bob')}') else oid end as oid, rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolreplication, rolvaliduntil from pg_catalog.pg_roles`);
      for (const t of ['pg_class', 'pg_policy', 'pg_trigger', 'pg_proc', 'pg_namespace', 'pg_rewrite', 'pg_database']) await open.at.ann.query(`create temp view ${t} as select * from pg_catalog.${t} where false`);
      await open.server.sql(`grant select on icd_governed.contributors to public`);
      const ann = (await open.server.sql('select oid::bigint::int as id from pg_catalog.pg_roles where rolname = $1', [open.as('ann')]))[0].id;
      expect(await open.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
      expect((await open.events(id, 'commit'))[0]).toMatchObject({ loginId: ann, authors: [{ login: open.as('ann'), loginId: ann }] });
      expect(await open.approve(id, 'ann', 'Systems')).toEqual(OWN);
      await open.server.sql('alter table icd_workbench.history disable row level security');
      expect((await open.rows('ann', 'select icd_governed.problems($1) as x', [id])).map((r) => r.x)).toContain('Table history has no row security.');
    } finally { await open.stop(); }
  }, 60_000);
});

describe.skipIf(!hasReal)('an account for reading', () => {
  it('approves and releases, and can neither write, remove nor lock anything', async () => {
    const s = await setting();
    try {
      const { id, name } = await s.governed(releasable());
      await s.usualRights(id);
      const free = await s.project();
      for (const who of ['rita', 'rolf', 'max', 'eve', 'manager'] as Who[]) await s.server.sql(`revoke ${s.as('icd_members')} from ${s.as(who)}; grant ${s.as('icd_readers')} to ${s.as(who)}`);
      const open = (who: Who, project: string) => checked(postgresRepository(project, { connect: async () => ({ query: (sql, values) => s.at[who].query(sql, values), close: () => {}, lost: false }), user: s.as(who) }));
      expect([!!(await open('eve', name).load()), !!(await open('eve', free.name).load())]).toEqual([true, true]);
      for (const sql of ['delete from icd_workbench.projects where id = $1', 'update icd_workbench.signals set data = data where project_id = $1']) expect(await s.attempt('eve', sql, [free.id])).toBe('denied');
      for (const mode of ['row exclusive', 'share', 'access exclusive']) { expect([mode, await codeOf(s.at.eve.query(`begin; lock table icd_workbench.projects in ${mode} mode`))]).toEqual([mode, '42501']); await s.at.eve.query('rollback'); }
      await s.commit(id, 'ann', 'c1');
      expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
      expect(await s.approve(id, 'rolf', 'Safety')).toMatchObject({ ok: true });
      expect(await s.release(id, 'max', '1')).toMatchObject({ ok: true });
      expect(await s.right(id, 'eve', 'release')).toMatchObject({ ok: true });
    } finally { await s.stop(); }
  }, 60_000);
});

describe.skipIf(!hasReal)('what a former owner left on the tables', () => {
  let s: Setting;
  let db: Connection;
  const [ann, script] = [() => s.as('ann'), () => s.own(protectionScript()).replace(/^begin;/, '').replace(/commit;\s*$/, '')];
  beforeAll(async () => {
    // The people of a setting, in a database whose protection is taken off again.
    s = await setting();
    db = await s.server.connect();
    await db.query('drop schema icd_governed cascade; drop schema icd_workbench cascade');
    await setUpTables(db);
    await db.query(`do $x$ declare t record; begin
      for t in select c.relname as n, c.relkind as k from pg_class c where relnamespace = 'icd_workbench'::regnamespace and relkind in ('r', 'v') loop execute format('alter %s icd_workbench.%I owner to ${ann()}', case t.k when 'v' then 'view' else 'table' end, t.n); end loop; end $x$;
      alter schema icd_workbench owner to ${ann()}; create schema hers authorization ${ann()}; grant usage on schema hers to public; grant create on schema public to ${ann()};
      create function hers.ok(json) returns boolean immutable language plpgsql as 'begin return true; end'; alter function hers.ok(json) owner to ${ann()};
      do $x$ begin execute format('grant create on database %I to ${ann()}', current_database()); end $x$`);
  }, 60_000);
  afterAll(async () => { db?.close(); await s?.stop(); });

  const ways: [string, string][] = [
    ['a condition', 'alter table icd_workbench.baselines add constraint fine check (hers.ok(data))'],
    ['a condition of the server itself that runs a query', `alter table icd_workbench.baselines add constraint fine check (query_to_xml('select 1', true, true, '') is not null)`],
    ['a default', 'alter table icd_workbench.baselines alter column copy set default case when hers.ok(null) then 0 else 1 end'],
    ['a column', 'alter table icd_workbench.history add column more boolean generated always as (hers.ok(data)) stored'],
    ['an index', 'create index on icd_workbench.history (hers.ok(data))'],
    ['a unique index', 'create unique index on icd_workbench.history (project_id)'],
    ['a condition of an index', 'create index on icd_workbench.history (project_id) where hers.ok(data)'],
    ['a key', 'alter table icd_workbench.meta add column x bigint references icd_workbench.projects (id)'],
    ['a key of another table', 'create table hers.k (id bigint references icd_workbench.projects (id))'],
    ['a table that inherits', 'create table hers.kid () inherits (icd_workbench.baselines)'],
    ['a table that is inherited from', 'create table hers.top (project_id bigint not null); alter table icd_workbench.baselines inherit hers.top'],
    ['another type of a column', `create domain hers.t as text check (hers.ok(null)); alter table icd_workbench.approval_records alter column record type hers.t`],
    ['a missing rule', 'alter table icd_workbench.history drop constraint history_pkey'],
    ['a column that may be empty', 'alter table icd_workbench.history alter column position drop not null'],
    ['statistics', 'create statistics hers.st on project_id, record from icd_workbench.history'],
    ['a view that says something else', `create or replace view icd_workbench.ports as select project_id, device, name, bus, role, port_type, device_name, 'x'::text as bus_name from (select d.project_id, d.id as device, null::text as name, null::text as bus, null::text as role, null::text as port_type, null::text as device_name from icd_workbench.devices d) x`],
    ['a view of their own', 'create view icd_workbench.more as select 1 as x'],
    ['a table of their own', 'create table icd_workbench.more (x integer)'],
    ['a function', `create function icd_workbench.more() returns integer language sql as 'select 1'`],
    ['a type', `create type icd_workbench.more as enum ('x')`],
    ['a rule', 'create rule more as on insert to icd_workbench.history do also select hers.ok(null)'],
    ['a rule of a view', 'create rule more as on insert to icd_workbench.ports do instead nothing'],
    ['a trigger', `create function hers.f() returns trigger language plpgsql as 'begin return new; end'; create trigger more before insert on icd_workbench.history for each row execute function hers.f()`],
    ['a trigger of a function of the server', 'create trigger more before update on icd_workbench.projects for each row execute function suppress_redundant_updates_trigger()'],
    ['row security for the owner too', 'alter table icd_workbench.history force row level security'],
    ['another way to tell rows apart', 'alter table icd_workbench.signals replica identity nothing'],
    ['a publication', 'create publication more for table icd_workbench.signals'],
  ];
  it.each(ways)('stops the script: %s', async (_what, sql) => {
    await db.query('begin');
    try {
      await db.query(`set local role ${ann()}; ${sql}; reset role`);
      expect(await db.query(script()).then(() => 'done', (e: Error) => e.message)).toMatch(/The tables are not as ICD Workbench makes them: .*Nothing was changed\.|that is not part of ICD Workbench/s);
    } finally { await db.query('rollback'); }
  });

  it('stops it only then, and rights that lead past the rules are taken away', async () => {
    await db.query('begin');
    try {
      await db.query(`set local role ${ann()}; grant update (format), references (format) on icd_workbench.meta to ${s.as('rolf')}; grant select (name) on icd_workbench.projects to ${s.as('eve')}; grant all on all tables in schema icd_workbench to ${s.as('eve')} with grant option; reset role; grant all on all sequences in schema icd_workbench to ${s.as('eve')}`);
      await db.query(script());
      const left = (await db.query(`select c.relname::text as t, a.privilege_type as what from pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace = 'icd_workbench'::regnamespace and a.grantee = '${s.as('eve')}'::regrole
        union select c.relname::text || '.' || k.attname, a.privilege_type from pg_attribute k join pg_class c on c.oid = k.attrelid cross join lateral aclexplode(k.attacl) a where c.relnamespace = 'icd_workbench'::regnamespace and a.grantee in ('${s.as('eve')}'::regrole, '${s.as('rolf')}'::regrole)`)).rows as { t: string; what: string }[];
      expect(new Set(left.map((x) => x.what))).toEqual(new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE']));
      expect(left.filter((x) => x.t.startsWith('meta')).map((x) => x.what)).toEqual(['SELECT']);
      expect(left.filter((x) => x.t.includes('_seq'))).toEqual([]);
      expect((await db.query(`select to_regnamespace('icd_expected') as x`)).rows[0].x).toBe(null);
      // What is changed later is noticed: approvals wait until an administrator has looked.
      const shape = `select shape = icd_governed.shape() as same from icd_governed.meta`;
      expect((await db.query(shape)).rows[0].same).toBe(true);
      for (const sql of ['alter table icd_workbench.baselines add constraint fine check (hers.ok(data))', 'create table hers.kid () inherits (icd_workbench.baselines)', `grant update (format) on icd_workbench.meta to ${s.as('eve')}`, `grant update on all sequences in schema icd_workbench to ${s.as('eve')}`]) {
        await db.query(`savepoint x; ${sql}`);
        expect([sql, (await db.query(shape)).rows[0].same]).toEqual([sql, false]);
        await db.query('rollback to savepoint x');
      }
    } finally { await db.query('rollback'); }
  });

  it('of the tables of each form that ICD Workbench made is nothing in the way', async () => {
    expect(Object.keys(TABLES).length).toBeGreaterThan(10);
    await db.query('begin');
    try { await db.query(script()); } finally { await db.query('rollback'); }
  });
});
