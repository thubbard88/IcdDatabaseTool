// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RECORD_PARTS } from '../../src/core/stored/acts';
import { FORM } from '../../src/core/stored/names';
import { PROTECTION_FORMAT, protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables } from '../../src/storage/postgresRepository';
import { canonical, checksum, sha256 } from '../../src/core/sha256';
import { sampleProject } from '../../src/webview/model/sample';
import { hasReal, postgresStorage } from '../postgresServer';
import { codeOf, setting, type Setting, type Who } from './setting';

/**
 * What each account can and cannot do in a governed project, with the functions
 * and with SQL of its own: src/storage/postgresProtection.ts, for the acceptance
 * lines in docs/design/governed-projects.md, section 6. Needs a real server, as
 * the embedded engine has neither accounts nor two sessions.
 */

describe.skipIf(!hasReal)('a governed project', () => {
  let s: Setting;
  let p: number;
  let other: number;
  let free: number;
  let made = 0;
  const as = (name: string) => s.as(name);
  const [rows, call, attempt, commit, approve, release, right] = [
    (...x: Parameters<Setting['rows']>) => s.rows(...x), (...x: Parameters<Setting['call']>) => s.call(...x), (...x: Parameters<Setting['attempt']>) => s.attempt(...x),
    (who: Who, name: string, project = p) => s.commit(project, who, name), (who: Who, role: string) => s.approve(p, who, role), (who: Who, label: string) => s.release(p, who, label),
    (who: Who, what: string, role = '', give = true) => s.right(p, who, what, role, give)];
  const state = (project = p) => s.state(project);
  const events = (action: string, project = p) => s.events(project, action);
  const problems = async () => (await rows('manager', 'select icd_governed.verify($1) as x', [p])).map((r) => r.x);
  const approveAll = async () => { expect(await approve('rita', 'Systems')).toMatchObject({ ok: true }); expect(await approve('rolf', 'Safety')).toMatchObject({ ok: true }); };
  const code = codeOf;

  beforeAll(async () => { s = await setting(); other = (await s.governed()).id; free = (await s.project()).id; }, 60_000);
  beforeEach(async () => { p = (await s.governed()).id; await s.usualRights(p); });
  afterAll(() => s?.stop());

  it('goes from commit to approvals to release, and the release holds what was committed', async () => {
    expect(await commit('ann', 'c1')).toMatchObject({ ok: true });
    await approveAll();
    expect(await release('max', '2.4')).toMatchObject({ ok: true });
    const [b] = await rows('eve', `select data from icd_workbench.baselines where project_id = $1 and record = '2.4'`, [p]) as { data: any }[];
    expect(checksum(b.data.snapshot)).toBe(b.data.checksum);
    expect(b.data).toMatchObject({ actor: as('max'), checksum: (await state()).checksum, approvals: { missing: [] } });
    expect(b.data.approvals.given.map((a: { name: string }) => a.name).sort()).toEqual([as('rita'), as('rolf')]);
    expect(await problems()).toEqual([]);
  });

  it('works out the same checksum as the workbench', async () => {
    const odd = { b: [1, -2.5e-7, 1e21, 0.1, null, true, [], {}], a: 'ü "\\/\b\f\n\r\t\u0001\u007f\u2028😀', 10: 'x', 9: { é: 1, z: 2, Z: 3, '': 4 } };
    for (const x of [odd, sampleProject()]) {
      const text = JSON.stringify(x);
      expect((await s.server.sql('select icd_governed.canonical($1::json) as t', [text]))[0].t).toBe(canonical(JSON.parse(text)));
      expect((await s.server.sql('select icd_governed.checksum($1::json) as t', [text]))[0].t).toBe(checksum(JSON.parse(text)));
    }
  });

  describe('an editor', () => {
    it('cannot approve, release, change the rules or give rights', async () => {
      await commit('ann', 'c1');
      expect(await approve('bob', 'Systems')).toMatchObject({ ok: false, why: 'This account may not give this approval.' });
      expect(await release('bob', '2.4')).toMatchObject({ ok: false, why: 'This account may not release.' });
      expect(await call('bob', 'set_policy', p, ['Systems'], true, 'easier')).toMatchObject({ ok: false });
      for (const who of ['rita', 'max', 'eve'] as Who[]) {
        const decision = JSON.stringify({ finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'Ann', date: '2026-01-01' });
        for (const what of [decision, null]) expect(await call(who, 'decide', p, 'rule/x', what, 'is meant so')).toMatchObject({ ok: false, why: 'This account may not edit.' });
      }
      expect(await call('bob', 'set_right', p, as('bob'), 'release', '', true, 'me')).toMatchObject({ ok: false });
      expect((await events('refused')).map((e) => [e.login, e.tried])).toEqual([[as('bob'), 'approve'], [as('bob'), 'release'], [as('bob'), 'policy'], ...['rita', 'max', 'eve'].flatMap((x) => [[as(x), 'decide'], [as(x), 'decide']]), [as('bob'), 'right']]);
    });

    it('changes the working copy with SQL, and nothing that is recorded', async () => {
      await commit('ann', 'c1');
      await approveAll();
      await release('max', '2.4');
      const kept = async () => {
        const all: unknown[] = [];
        for (const t of ['icd_workbench.history', 'icd_workbench.baselines', 'icd_workbench.approval_records', 'icd_workbench.dispositions', 'icd_workbench.project_parts', 'icd_governed.events', 'icd_governed.rights', 'icd_governed.projects']) all.push(await s.server.sql(`select x::text from ${t} x where project_id = $1 order by 1`, [p]));
        return JSON.stringify(all);
      };
      const before = await kept();
      const outcomes: unknown[] = [];
      for (const who of ['ann', 'rita', 'max', 'eve'] as Who[]) {
        for (const t of ['history', 'baselines', 'approval_records', 'dispositions']) {
          outcomes.push(await attempt(who, `update icd_workbench.${t} set data = '{}' where project_id = $1`, [p]), await attempt(who, `delete from icd_workbench.${t} where project_id = $1`, [p]),
            await attempt(who, `insert into icd_workbench.${t} (project_id, record, position, data) values ($1, 'forged', -99, '{"label":"9.9"}')`, [p]));
        }
        for (const name of ['committed', 'baselines', 'history', 'approvals', 'missingApprovals', 'approvalRecords']) {
          outcomes.push(await attempt(who, `update icd_workbench.project_parts set kind = 'value', value = '[]' where project_id = $1 and name = $2`, [p, name]), await attempt(who, `delete from icd_workbench.project_parts where project_id = $1 and name = $2`, [p, name]));
        }
        outcomes.push(await attempt(who, `update icd_workbench.project_parts set name = 'committed' where project_id = $1 and name = 'nextRelease'`, [p]));
        for (const t of ['events', 'rights', 'projects', 'contributors']) {
          outcomes.push(await attempt(who, `delete from icd_governed.${t}`), await attempt(who, `update icd_governed.${t} set project_id = project_id`));
          expect(await code(s.at[who].query(`truncate icd_governed.${t} cascade`))).toBe('42501');
        }
        // Removing the project would take everything with it.
        outcomes.push(await attempt(who, 'delete from icd_workbench.projects where id = $1', [p]));
      }
      expect(outcomes.filter((x) => x !== 0 && x !== 'denied')).toEqual([]);
      expect(await kept()).toBe(before);
      expect(await attempt('ann', `update icd_workbench.signals set data = data where project_id = $1`, [p])).toBeGreaterThan(0);
      expect(await attempt('eve', `update icd_workbench.signals set data = data where project_id = $1`, [p])).toBe(0);
    });

    it('cannot become someone else, or get at the functions behind the functions', async () => {
      for (const sql of [`set role ${as('icd_owner')}`, `set session authorization ${as('rita')}`, `set role ${as('rita')}`, `select icd_governed.record(${p}, 'approve', '{}')`, `select icd_governed.put_part(${p}, 'committed', '{}')`,
        `select icd_governed.govern(${free}, '${as('ann')}', array['x'], true, 'x')`, 'alter table icd_governed.events disable trigger keep', 'alter table icd_workbench.baselines disable row level security', 'drop table icd_governed.events', 'set session_replication_role = replica',
        `create or replace function icd_governed.may(p bigint, wanted text, as_role text default null) returns boolean language sql as 'select true'`]) {
        expect([sql, await code(s.at.ann.query(sql))]).toEqual([sql, '42501']);
      }
    });

    it('is not helped by tables and functions of their own with the same names', async () => {
      await s.at.ann.query(`create temp table rights as select ${p}::bigint as project_id, session_user::name as login, 'release'::text as what; create temp table projects (project_id bigint);
        create function pg_temp.sha256(bytea) returns bytea language sql as 'select ''\\x00''::bytea'; set search_path = pg_temp, icd_governed, pg_catalog`);
      expect(await release('ann', '9.9')).toMatchObject({ ok: false, why: 'This account may not release.' });
      await s.at.ann.query('reset search_path');
      expect(await problems()).toEqual([]);
    });

    it('is still held when given the rights to all tables, as the guide of today says, and by a role that may write anywhere', async () => {
      await s.server.sql(`grant insert, update, delete on all tables in schema icd_workbench to ${as('bob')}`);
      await s.server.sql(`grant pg_write_all_data to ${as('bob')}`);
      try {
        expect(await attempt('bob', `update icd_workbench.history set data = '{}' where project_id = $1`, [p])).toBe(0);
        expect(await attempt('bob', `update icd_governed.events set sum = ''`)).toBe(0);
        expect(await attempt('bob', `insert into icd_governed.rights values ($1, $2, 1, 'release')`, [p, as('bob')])).toBe('denied');
      } finally { await s.server.sql(`revoke pg_write_all_data from ${as('bob')}; revoke insert, update, delete on icd_workbench.meta from ${as('bob')}`); }
      expect(await problems()).toEqual([]);
    });
  });

  it('refuses a commit that is not on the newest, or whose checksum is not that of the design', async () => {
    const empty = Object.fromEntries(['signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'devices', 'buses', 'realizations', 'subscriptions', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes'].map((k) => [k, []]));
    const design = JSON.stringify(empty);
    const good = { id: 'x', rev: 'x', message: 'x', format: FORM, changes: [], design: checksum(empty) };
    expect(await call('ann', 'commit', p, 7, JSON.stringify(good), design)).toMatchObject({ ok: false, why: 'Someone else committed first.' });
    expect(await call('ann', 'commit', p, 1, JSON.stringify({ ...good, design: checksum({}) }), design)).toMatchObject({ ok: false, why: expect.stringContaining('another checksum') });
    expect(await call('ann', 'commit', p, 1, null, null)).toMatchObject({ ok: false });
    expect(await call('eve', 'commit', p, 1, JSON.stringify(good), design)).toMatchObject({ ok: false });
  });

  describe('an approval', () => {
    it('is only for what was seen, and only in the role that was given', async () => {
      await commit('ann', 'c1');
      const now = await state();
      const seen = [now.commit_no, now.checksum, now.policy_no, now.decisions_no] as unknown[];
      for (let i = 0; i < 4; i++) for (const wrong of [i === 1 ? 'x' : 99, null]) expect(await call('rita', 'approve', p, ...seen.map((v, k) => (k === i ? wrong : v)), 'Systems')).toMatchObject({ ok: false });
      expect(await approve('rita', 'Safety')).toMatchObject({ ok: false });
      expect(await call('rita', 'approve', p, ...seen, null)).toMatchObject({ ok: false });
      expect(await approve('rita', 'Systems')).toMatchObject({ ok: true });
      expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'These approvals are missing: Safety.' });
    });

    it('does not count after a new commit, other rules, another decision, a revocation or the loss of the right', async () => {
      const ways: [string, () => Promise<unknown>][] = [
        ['commit', () => commit('ann', `again ${++made}`)],
        ['policy', () => call('manager', 'set_policy', p, ['Systems', 'Safety'], false, 'same again')],
        ['decision', () => call('ann', 'decide', p, 'rule/x', JSON.stringify({ finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'Ann', date: '2026-01-01' }), 'is meant so')],
        ['revoked', async () => call('rita', 'revoke_approval', p, (await events('approve')).filter((e) => e.role === 'Systems').at(-1)!.number, 'saw a mistake')],
        ['right', () => right('rita', 'review', 'Systems', false)],
      ];
      for (const [name, change] of ways) {
        await commit('ann', name);
        await approveAll();
        expect([name, await change()]).toEqual([name, expect.objectContaining({ ok: true })]);
        expect([name, await release('max', name)]).toEqual([name, expect.objectContaining({ ok: false, why: expect.stringContaining('missing: Systems') })]);
      }
      expect(await events('revoke')).toMatchObject([{ login: as('rita'), reason: 'saw a mistake' }]);
    });

    it('does not count again when the design goes back to what was approved', async () => {
      await commit('ann', 'c1');
      await approveAll();
      const [{ value }] = await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]);
      const was = (await state()).checksum;
      await commit('ann', 'c2');
      expect(await call('ann', 'commit', p, (await state()).commit_no, JSON.stringify({ id: 'back', rev: 'back', format: FORM, message: 'back', changes: [{ path: ['signals'] }], design: was }), JSON.stringify(value))).toMatchObject({ ok: true });
      expect((await state()).checksum).toBe(was);
      expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'These approvals are missing: Systems, Safety.' });
    });

    it('is not for one’s own work, also when another person committed it, unless the rules allow it', async () => {
      await right('ann', 'review', 'Systems');
      await commit('ann', 'c1');
      expect(await approve('ann', 'Systems')).toMatchObject({ ok: false, why: 'Nobody approves their own work in this project.' });
      await commit('bob', 'c2');
      expect(await approve('ann', 'Systems')).toMatchObject({ ok: false });
      await approveAll();
      await release('max', '2.4');
      expect(await attempt('ann', `update icd_workbench.signals set data = data where project_id = $1`, [p])).toBeGreaterThan(0);
      await commit('bob', 'c3');
      expect((await events('commit')).at(-1)!.authors).toHaveLength(2);
      expect(await approve('ann', 'Systems')).toMatchObject({ ok: false });
      await call('manager', 'set_policy', p, ['Systems', 'Safety'], true, 'two people only');
      expect(await approve('ann', 'Systems')).toMatchObject({ ok: true });
    });

    it('from before does not count and is marked as not verified', async () => {
      const [e] = await events('governed');
      expect(e.verified).toBe(false);
      expect(e.earlier.some((x: { in: string }) => x.in === 'approval_records')).toBe(true);
      expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'These approvals are missing: Systems, Safety.' });
    });
  });

  it('keeps a release to the letter when the next one takes its place, and never uses a label twice', async () => {
    await commit('ann', 'c1');
    await approveAll();
    await release('max', '2.4');
    const first = () => s.server.sql(`select data::text, position from icd_workbench.baselines where project_id = $1 and record = '2.4'`, [p]);
    const before = await first();
    await commit('ann', 'c2');
    await approveAll();
    expect(await release('max', ' 2.4 ')).toMatchObject({ ok: false, why: 'This label was used before.' });
    expect(await release('max', '2.5')).toMatchObject({ ok: true });
    expect(await first()).toEqual(before);
  });

  it('shows one project to nobody who has rights in another only', async () => {
    const tables = (await s.server.sql(`select c.relname as t from pg_class c where c.relnamespace = 'icd_workbench'::regnamespace and c.relkind in ('r', 'v') and c.relname <> 'meta'`)).map((r) => r.t as string);
    expect(tables.length).toBeGreaterThan(20);
    for (const t of tables) {
      const id = t === 'projects' ? 'id' : 'project_id';
      expect([t, await rows('ann', `select ${id} from icd_workbench.${t} where ${id} = $1 limit 1`, [other])]).toEqual([t, []]);
    }
    expect(await rows('ann', 'select from icd_governed.events where project_id = $1', [other])).toEqual([]);
    expect(await attempt('ann', `insert into icd_workbench.signals (project_id, record, position, data) values ($1, 'x', 1, '{}')`, [other])).toBe('denied');
    expect(await code(s.at.ann.query(`update icd_workbench.signals set project_id = $1 where project_id = $2`, [other, p]))).toBe('42501');
    expect(await call('ann', 'commit', other, 1, '{}', '{}')).toEqual({ ok: false, why: 'There is no such project for this account.' });
    expect(await call('ann', 'commit', 999999, 1, '{}', '{}')).toEqual({ ok: false, why: 'There is no such project for this account.' });
  });

  it('would show it through the views as they are now', async () => {
    await s.server.sql('alter view icd_workbench.ports reset (security_invoker)');
    try {
      expect(await rows('ann', 'select from icd_workbench.ports where project_id = $1 limit 1', [other])).toHaveLength(1);
      await commit('ann', 'c1');
      expect(await approve('rita', 'Systems')).toMatchObject({ ok: false, why: expect.stringContaining('View ports shows rows of every project.') });
    } finally { await s.server.sql('select icd_governed.protect()'); }
  });

  it('refuses approvals and releases while a protection is off', async () => {
    await commit('ann', 'c1');
    await approveAll();
    await s.server.sql('create table icd_workbench.later (project_id bigint)');
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: expect.stringContaining('Table later has no row security.') });
    await s.server.sql('drop table icd_workbench.later');
    await s.server.sql(`grant ${as('icd_owner')} to ${as('eve')}`);
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: expect.stringContaining('is above the rules') });
    await s.server.sql(`revoke ${as('icd_owner')} from ${as('eve')}`);
    expect(await release('max', '2.4')).toMatchObject({ ok: true });
  });

  it('gives no right to a new login with the name of an old one', async () => {
    await s.server.sql(`update icd_governed.rights set login_id = 1 where project_id = $1 and login = $2`, [p, as('max')]);
    expect(await rows('max', 'select from icd_workbench.projects where id = $1', [p])).toEqual([]);
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'There is no such project for this account.' });
  });

  it('lets a revocation win over a release that began before it', async () => {
    await commit('ann', 'c1');
    await approveAll();
    const now = await state();
    await s.at.max.query('begin isolation level repeatable read');
    await s.at.max.query('select 1 from icd_governed.projects');
    await call('rita', 'revoke_approval', p, (await events('approve')).find((e) => e.role === 'Systems')!.number, 'wait');
    expect(await code(s.at.max.query(`select icd_governed.release($1, $2, $3, $4, '2.4', '{}', '')`, [p, now.commit_no, now.checksum, now.policy_no]))).toBe('40001');
    await s.at.max.query('rollback');
    expect(await release('max', '2.4')).toMatchObject({ ok: false });
  });

  it('leaves a project without rules as it was', async () => {
    expect(await attempt('ann', `update icd_workbench.history set data = data where project_id = $1`, [free])).toBeGreaterThan(0);
    const store = postgresStorage(s.server);
    await s.at.ann.query('insert into icd_workbench.projects (name, format) values ($1, 2) returning id', [store.path]);
    expect(await attempt('ann', 'delete from icd_workbench.projects where name = $1', [store.path])).toBe(1);
  });

  describe('against an administrator', () => {
    const alter = async (sql: string, values: unknown[]) => {
      const c = await s.server.connect();
      try { await c.query('begin; set local session_replication_role = replica'); await c.query(sql, values); await c.query('commit'); } finally { c.close(); }
    };

    it('stops a change made by mistake', async () => {
      await commit('ann', 'c1');
      for (const t of ['icd_workbench.history', 'icd_workbench.baselines', 'icd_governed.events']) for (const sql of [`update ${t} set data = data where project_id = ${p}`, `delete from ${t} where project_id = ${p}`]) expect([sql, await code(s.server.sql(sql))]).toEqual([sql, '42501']);
      expect(await code(s.server.sql('truncate icd_governed.events'))).toBe('42501');
      expect(await code(s.server.sql(`delete from icd_workbench.projects where id = ${p}`))).not.toBe('done');
    });

    it('releases no design that was changed without a commit', async () => {
      await commit('ann', 'c1');
      await approveAll();
      await alter(`update icd_workbench.project_parts set value = replace(value::text, '"c1"', '"cX"')::json where project_id = $1 and name = 'committed'`, [p]);
      expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'The committed design was changed without a commit.' });
      expect(await problems()).not.toEqual([]);
    });

    it('shows a change to a release, an event or the history', async () => {
      await commit('ann', 'c1');
      await approveAll();
      await release('max', '2.4');
      expect(await problems()).toEqual([]);
      await alter(`update icd_workbench.baselines set data = replace(data::text, 'Released', 'released')::json where project_id = $1 and record = '2.4'`, [p]);
      expect(await problems()).toEqual(['baselines 2.4 was changed or removed.']);
      await alter(`delete from icd_workbench.history where project_id = $1 and record = 'c1'`, [p]);
      expect(await problems()).toContain('history c1 was changed or removed.');
      const [{ number }] = await events('approve');
      await alter(`update icd_governed.events set data = replace(data::text, 'Systems', 'Sustems')::json where project_id = $1 and number = $2`, [p, number]);
      expect(await problems()).toContain(`Event ${number} was changed.`);
    });

    it('does not show it once all sums were worked out again, unless a sum was kept elsewhere', async () => {
      await commit('ann', 'c1');
      const all = async () => (await rows('eve', 'select number::int, data::text as data, previous, sum from icd_governed.events where project_id = $1 order by number', [p])) as { number: number; data: string; previous: string; sum: string }[];
      const exported = await all();
      // An export can be checked without the database.
      for (const [i, e] of exported.entries()) { expect(e.previous).toBe(exported[i - 1]?.sum ?? ''); expect(e.sum).toBe(sha256(e.previous + e.data)); }
      const last = exported.at(-1)!;
      let previous = '';
      for (const e of exported) {
        const data = e.data.replaceAll(as('ann'), as('bob'));
        const sum = sha256(previous + data);
        await alter('update icd_governed.events set data = $3, previous = $4, sum = $5 where project_id = $1 and number = $2', [p, e.number, data, previous, sum]);
        previous = sum;
      }
      await alter('update icd_governed.projects set last_sum = $2 where project_id = $1', [p, previous]);
      expect(await problems()).toEqual([]);
      expect((await rows('eve', 'select icd_governed.verify($1, $2, $3) as x', [p, last.number, last.sum])).map((r) => r.x)).toEqual([`Event ${last.number} is not the one that was exported.`]);
    });
  });

  it('cannot record a refusal that the caller takes back', async () => {
    await s.at.bob.query('begin');
    expect(await release('bob', '2.4')).toMatchObject({ ok: false });
    await s.at.bob.query('rollback');
    expect(await events('refused')).toEqual([]);
  });

  it('closes the parts of a project that hold records or its rules, and no others', async () => {
    const [{ x }] = await s.server.sql(`select pg_get_expr(polqual, polrelid) as x from pg_policy where polname = 'changed' and polrelid = 'icd_workbench.project_parts'::regclass`);
    expect([...(x as string).matchAll(/'(\w+)'::text/g)].map((m) => m[1]).filter((n) => n !== 'none' && n !== 'edit').sort()).toEqual([...new Set([...RECORD_PARTS, 'releasePolicy'])].sort());
  });

  it('makes a release in the form of the workbench, and has the form this version knows', async () => {
    await commit('ann', 'c1');
    await approveAll();
    await release('max', '2.4');
    expect((await rows('eve', `select data ->> 'format' as f from icd_workbench.baselines where project_id = $1 and record = '2.4'`, [p]))[0].f).toBe(String(FORM));
    expect((await rows('eve', 'select format from icd_governed.meta'))[0].format).toBe(PROTECTION_FORMAT);
  });

  it('refuses a record that the workbench could not read, as it would stay for good', async () => {
    const [{ value }] = await s.server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [p]);
    const good = { id: 'x', rev: 'x', message: 'x', format: FORM, design: checksum(value) };
    for (const wrong of [{ message: undefined }, { message: 7 }, { id: '' }, { rev: null }, { author: 1 }, { parents: [''] }, { parents: 'x' }, { items: [1] }, { changes: [{}] }, { changes: [{ path: [1] }] }, { format: '4' }, { format: undefined }, { format: 99 }, { format: 2 }, { format: 4.5 }]) {
      expect([wrong, await call('ann', 'commit', p, 1, JSON.stringify({ ...good, ...wrong }), JSON.stringify(value))]).toEqual([wrong, { ok: false, why: expect.stringContaining('not one that ICD Workbench can read') }]);
    }
    expect(await call('ann', 'commit', p, 1, JSON.stringify(good), JSON.stringify({ ...(value as object), buses: {} }))).toMatchObject({ ok: false, why: 'There is no design to commit.' });
    expect(await call('ann', 'decide', p, 'x', '{"finding":"x"}', 'why')).toMatchObject({ ok: false });
    await commit('ann', 'c1');
    await approveAll();
    const now = await state();
    for (const wrong of ['{}', 'null', '{"errors":0,"warnings":"0"}', '{"errors":0,"warnings":0,"decisions":[{}]}', '{"errors":0,"warnings":0,"accepted":"x"}']) {
      expect([wrong, await call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, '2.4', wrong, 'test')]).toEqual([wrong, { ok: false, why: expect.stringContaining('what the checks found') }]);
    }
    for (const label of ['', ' ', '\t', 'a\nb', null]) expect((await call('max', 'release', p, now.commit_no, now.checksum, now.policy_no, label, '{"errors":0,"warnings":0}', 'test')).ok).toBe(false);
  });

  it('counts whoever moves a record in from another project as an author', async () => {
    await right('ann', 'review', 'Systems');
    await s.server.sql(`insert into icd_workbench.signals (project_id, record, position, data) values ($1, 'moved', 999, '{"id":"moved","name":"Moved","type":"float"}')`, [free]);
    expect(await attempt('ann', `update icd_workbench.signals set project_id = $1 where project_id = $2 and record = 'moved'`, [p, free])).toBe(1);
    await commit('bob', 'c1');
    expect(await approve('ann', 'Systems')).toMatchObject({ ok: false, why: 'Nobody approves their own work in this project.' });
  });

  it('does not count whoever writes only targets, bindings and marks, and holds those to the same rights', async () => {
    const put = `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'ICD-TGT-0001', '{"id":"ICD-TGT-0001"}')`;
    expect(await attempt('eve', put, [p])).toBe('denied');
    expect(await attempt('ann', put, [other])).toBe('denied');
    await right('ann', 'review', 'Systems');
    expect(await attempt('ann', put, [p])).toBe(1);
    expect(await attempt('rita', 'delete from icd_workbench.integration_records where project_id = $1', [p])).toBe(0);
    await commit('bob', 'c1');
    expect(await approve('ann', 'Systems')).toMatchObject({ ok: true });
  });

  it('keeps its name and that it is governed, and says who saved it', async () => {
    for (const change of [`name = 'mine'`, 'format = 4', 'format = 9999']) expect(await attempt('ann', `update icd_workbench.projects set ${change} where id = $1`, [p])).toBe('denied');
    expect(await attempt('ann', `update icd_workbench.projects set format = 1005, saved_by = 'someone' where id = $1`, [p])).toBe(1);
    expect((await rows('eve', 'select saved_by from icd_workbench.projects where id = $1', [p]))[0].saved_by).toBe(as('ann'));
  });

  it('is never without a project manager', async () => {
    expect(await call('manager', 'set_right', p, as('manager'), 'manage', '', false, 'leaving')).toMatchObject({ ok: false, why: expect.stringContaining('needs a project manager') });
    expect(await right('bob', 'manage')).toMatchObject({ ok: true });
    expect(await call('bob', 'set_right', p, as('manager'), 'manage', '', false, 'leaving')).toMatchObject({ ok: true });
    expect(await right('eve', 'edit')).toMatchObject({ ok: false });
  });

  it('gives no right to an account that is above the rules', async () => {
    for (const [on, off] of [['createrole', 'nocreaterole'], ['bypassrls', 'nobypassrls'], ['replication', 'noreplication'], ['superuser', 'nosuperuser']]) {
      await s.server.sql(`alter role ${as('eve')} ${on}`);
      try { expect([on, await right('eve', 'edit')]).toEqual([on, { ok: false, why: 'This account cannot have rights here.' }]); } finally { await s.server.sql(`alter role ${as('eve')} ${off}`); }
    }
    for (const role of ['pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files']) {
      await s.server.sql(`grant ${role} to ${as('eve')}`);
      try { expect([role, (await right('eve', 'edit')).ok]).toEqual([role, false]); } finally { await s.server.sql(`revoke ${role} from ${as('eve')}`); }
    }
  });

  it('tells nobody without a right in a project what is wrong in it, or how it stands', async () => {
    const [{ name }] = await s.server.sql('select name from icd_workbench.projects where id = $1', [other]);
    expect(await rows('ann', 'select icd_governed.standing($1) as x', [name])).toEqual([{ x: null }]);
    await s.server.sql('alter view icd_workbench.ports reset (security_invoker)');
    try {
      expect(await rows('ann', 'select icd_governed.problems($1) as x', [other])).toEqual([]);
      expect((await rows('ann', 'select icd_governed.problems($1) as x', [p])).length).toBeGreaterThan(0);
    } finally { await s.server.sql('select icd_governed.protect()'); }
  });

  describe('when somebody changes the protection', () => {
    const spoilt: [string, () => string, string | undefined][] = [
      ['a right to add triggers', () => `grant trigger on icd_workbench.history to ${as('ann')}`, 'can be emptied, or given triggers'],
      ['a right to empty a table', () => `grant truncate on icd_workbench.baselines to ${as('ann')}`, 'can be emptied, or given triggers'],
      ['a right to add tables', () => `grant create on schema icd_workbench to ${as('ann')}`, 'can add tables'],
      ['a way to an inner function', () => `grant execute on function icd_governed.record(bigint, text, json) to ${as('ann')}`, 'not as it was set up'],
      ['another rule for rows', () => 'create policy more on icd_workbench.history for all using (true)', 'not as it was set up'],
      ['a trigger that is off', () => 'alter table icd_workbench.history disable trigger keep', 'Trigger keep of history is switched off'],
      ['a trigger that is gone', () => 'drop trigger wrote_new on icd_workbench.signals', 'not as it was set up'],
      ['row security that is off', () => 'alter table icd_workbench.history disable row level security', 'Table history has no row security'],
      ['an owner who can sign in', () => `alter role ${as('icd_owner')} login`, 'can sign in as'],
      ['a table with another owner', () => `alter table icd_workbench.signals owner to ${as('ann')}`, 'does not belong to'],
    ];
    for (const [what, sql, said] of spoilt) {
      it(`refuses approvals and releases, and says why: ${what}`, async () => {
        await commit('ann', 'c1');
        expect(await approve('rita', 'Systems')).toMatchObject({ ok: true });
        await s.server.sql(sql());
        try {
          expect(await approve('rolf', 'Safety')).toMatchObject({ ok: false, why: expect.stringContaining(said!) });
          expect(await release('max', '2.4')).toMatchObject({ ok: false, why: expect.stringContaining(said!) });
        } finally {
          await s.server.sql(`alter role ${as('icd_owner')} nologin`);
          await s.server.sql('alter table icd_workbench.history enable trigger keep');
          await s.server.sql('select icd_governed.protect()');
        }
        // Set up again, it is whole, and the events say that it was done.
        expect(await approve('rolf', 'Safety')).toMatchObject({ ok: true });
        expect((await events('protected')).at(-1)).toMatchObject({ protection: PROTECTION_FORMAT });
        expect(await problems()).toEqual([]);
      });
    }
  });

  it('goes over new tables when the workbench brings the tables up to date', async () => {
    await s.server.sql('drop table icd_workbench.integration_records');
    await s.server.sql('update icd_workbench.meta set format = 3');
    const c = await s.server.connect();
    try { await setUpTables(c); } finally { c.close(); }
    expect((await events('protected')).at(-1)).toMatchObject({ tables: 4 });
    expect(await attempt('ann', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'ICD-TGT-0001', '{"id":"ICD-TGT-0001"}')`, [p])).toBe(1);
    expect(await attempt('eve', `insert into icd_workbench.integration_records (project_id, kind, id, data) values ($1, 'target', 'ICD-TGT-0002', '{"id":"ICD-TGT-0002"}')`, [p])).toBe('denied');
    expect(await rows('eve', 'select icd_governed.problems($1)', [p])).toEqual([]);
  });

  it('is only for a project in the present form, with an approval and a manager', async () => {
    const govern = (id: number, manager = as('manager'), roles = ['Systems'], self: boolean | null = false, reason = 'why') => s.server.sql('select icd_governed.govern($1, $2, $3, $4, $5)', [id, manager, roles, self, reason]).then(() => 'done', (e) => (e as Error).message);
    const { id } = await s.project();
    expect(await govern(999999)).toContain('no such project');
    expect(await govern(id, 'nobody')).toContain('cannot be the project manager');
    expect(await govern(id, s.server.at('').user)).toContain('cannot be the project manager');
    for (const x of [[[], false, 'why'], [[' '], false, 'why'], [['a'], null, 'why'], [['a'], false, ' ']] as [string[], boolean | null, string][]) expect(await govern(id, as('manager'), ...x)).toContain('at least one approval');
    await s.server.sql('update icd_workbench.projects set format = 2 where id = $1', [id]);
    expect(await govern(id)).toContain('save it first');
    await s.server.sql('update icd_workbench.projects set format = 4 where id = $1', [id]);
    expect(await govern(id)).toBe('done');
    expect(await govern(id)).not.toBe('done');
  });

  it('counts for nothing in a session that gave no proof of who it is', async (t) => {
    // Such a session, where the server lets connections over its own socket in unasked, as the images of PostgreSQL do.
    await s.server.sql('create extension if not exists dblink schema public');
    const [{ way }] = await s.server.sql(`select format('host=%s port=%s dbname=%s user=%s', split_part(current_setting('unix_socket_directories'), ',', 1), current_setting('port'), current_database(), $1::text) as way`, [as('ann')]);
    const there = await s.server.sql(`select who, proof from public.dblink($1, 'select session_user::text, system_user') as x (who text, proof text)`, [way]).catch(() => undefined);
    if (!there) return t.skip();
    expect(there).toEqual([{ who: as('ann'), proof: null }]);
    const seen = await s.server.sql(`select * from public.dblink($1, 'select (select count(*) from icd_workbench.signals where project_id = ${p}), icd_governed.may(${p}, ''edit''), icd_governed.commit(${p}, 1, ''{}'', ''{}'')::text') as x (n bigint, may boolean, answer text)`, [way]);
    expect(seen).toEqual([{ n: '0', may: false, answer: expect.stringContaining('There is no such project for this account.') }]);
  });
});

describe.skipIf(!hasReal)('setting up the protection', () => {
  const failed = (options: Parameters<typeof setting>[0]) => setting(options).then(async (x) => { await x.stop(); return 'done'; }, (e) => (e as Error).message);

  it('stops at a trigger of somebody else, which would run with the rights of the owner', async () => {
    expect(await failed({ before: async (c, as) => {
      await c.query(`grant usage, create on schema icd_workbench to ${as('ann')}; grant all on all tables in schema icd_workbench to ${as('ann')}; create schema hers authorization ${as('ann')}; set role ${as('ann')};
        create function hers.f() returns trigger language plpgsql as 'begin return new; end'; create trigger mine before insert on icd_workbench.history for each row execute function hers.f(); reset role`);
    } })).toContain('trigger mine that is not part of ICD Workbench');
  });

  it('takes away the rights that lead past it, keeps the others, and leaves the account that made the tables at work', async () => {
    const s = await setting({ before: async (c, as) => {
      await c.query(`grant usage, create on schema icd_workbench to ${as('ann')}; grant all on all tables in schema icd_workbench to ${as('ann')}`);
      await c.query(`do $x$ declare t regclass; begin for t in select oid from pg_class where relnamespace = 'icd_workbench'::regnamespace and relkind = 'r' loop execute format('alter table %s owner to %I', t, '${as('bob')}'); end loop; end $x$`);
    } });
    try {
      const { id } = await s.governed();
      await s.usualRights(id);
      for (const sql of ['truncate icd_workbench.history', 'truncate icd_workbench.signals cascade', 'create table icd_workbench.mine (x integer)',
        'create trigger mine before insert on icd_workbench.history for each row execute function suppress_redundant_updates_trigger()']) for (const who of ['ann', 'bob'] as Who[]) expect([who, sql, await codeOf(s.at[who].query(sql))]).toEqual([who, sql, '42501']);
      const free = await s.project();
      for (const who of ['ann', 'bob'] as Who[]) expect(await s.attempt(who, 'update icd_workbench.signals set data = data where project_id = $1', [free.id])).toBeGreaterThan(0);
      // Not even an administrator empties a table by mistake.
      expect(await codeOf(s.server.sql('truncate icd_workbench.signals'))).toBe('42501');
      await s.commit(id, 'ann', 'c1');
      expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
    } finally { await s.stop(); }
  }, 60_000);

  it('needs the newest tables, and is done once', async () => {
    expect(await failed({ before: async (c) => { await c.query('drop table icd_workbench.integration_records'); } })).toContain('of an older form');
    expect(await failed({ before: async (c) => { await c.query('drop schema icd_workbench cascade'); } })).toContain('no tables for ICD Workbench');
    const s = await setting();
    try { expect((await s.server.sql(s.own(protectionScript())).catch((e) => e as Error) as Error).message).toContain('has the protection already'); await s.server.sql('rollback'); } finally { await s.stop(); }
  }, 60_000);
});
