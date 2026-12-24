// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../../src/storage/postgresDriver';
import { PostgresRepository, setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { EMPTY } from '../../src/storage/repository';
import { canonical, checksum, sha256 } from '../../src/webview/lib/sha256';
import { sampleProject } from '../../src/webview/model/sample';
import { hasReal, postgresStorage, real, type Server } from '../postgresServer';

/**
 * PROTOTYPE for docs/design/governed-projects.md: what each login can and cannot do in a governed project, with the
 * functions and with SQL of its own. Needs a real server, as the embedded engine has neither logins nor two sessions.
 */

const SQL = fileURLToPath(new URL('governed.sql', import.meta.url));
const run = randomBytes(4).toString('hex');
const as = (name: string) => `${name}_${run}`;
const PEOPLE = ['manager', 'ann', 'bob', 'rita', 'rolf', 'max', 'eve'] as const;
type Who = (typeof PEOPLE)[number];
type Answer = { ok: boolean; why?: string; event?: number };

describe.skipIf(!hasReal)('a governed project', () => {
  let server: Server;
  const at = {} as Record<Who, Connection>;
  let p: number;
  let other: number;
  let free: number;
  let made = 0;

  const rows = async (who: Who, sql: string, values?: unknown[]) => (await at[who].query(sql, values)).rows;
  const call = async (who: Who, f: string, ...values: unknown[]) => (await rows(who, `select icd_governed.${f}(${values.map((_, i) => `$${i + 1}`)}) as a`, values))[0].a as Answer;
  /** "denied", or how many rows a statement changed: under row security a refusal can be silent. */
  const attempt = async (who: Who, sql: string, values?: unknown[]) => {
    try { return (await at[who].query(`with x as (${sql} returning 1) select count(*)::int as n from x`, values)).rows[0].n as number; } catch (e) { return (e as { code: string }).code === '42501' ? 'denied' : Promise.reject(e); }
  };
  const code = (work: Promise<unknown>) => work.then(() => 'done', (e) => (e as { code: string }).code);
  const state = async (project = p) => (await server.sql('select * from icd_governed.projects where project_id = $1', [project]))[0] as { commit_no: number; checksum: string; policy_no: number; decisions_no: number };
  const events = async (action: string, project = p) => (await server.sql('select data from icd_governed.events where project_id = $1 and action = $2 order by number', [project, action])).map((r) => r.data as Record<string, any>);
  const problems = async () => (await rows('manager', 'select icd_governed.verify($1) as x', [p])).map((r) => r.x);

  const commit = async (who: Who, name: string, project = p) => {
    const now = (await server.sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [project]))[0].value as { signals: object[] };
    const next = { ...now, signals: now.signals.map((s, i) => (i ? s : { ...s, description: name })) };
    return call(who, 'commit', project, (await state(project)).commit_no, JSON.stringify({ id: name, rev: name, message: name, design: checksum(next) }), JSON.stringify(next));
  };
  const approve = async (who: Who, role: string) => { const s = await state(); return call(who, 'approve', p, s.commit_no, s.checksum, s.policy_no, s.decisions_no, role); };
  const release = async (who: Who, label: string) => { const s = await state(); return call(who, 'release', p, s.commit_no, s.checksum, s.policy_no, label, '{"errors":0,"warnings":0}', 'test'); };
  const approveAll = async () => { expect(await approve('rita', 'Systems')).toMatchObject({ ok: true }); expect(await approve('rolf', 'Safety')).toMatchObject({ ok: true }); };
  const right = (who: Who, what: string, role = '', give = true, project = p) => call('manager', 'set_right', project, as(who), what, role, give, 'test');

  const project = async () => {
    const s = postgresStorage(server);
    await s.open().save({ ...sampleProject(), approvalRecords: [{ role: 'Systems', name: 'Rita', date: '2026-01-01', revision: 'r1', checksum: 'x' }] }, EMPTY);
    return Number((await server.sql('select id from icd_workbench.projects where name = $1', [s.path]))[0].id);
  };
  const governed = async () => {
    const id = await project();
    await server.sql(`select icd_governed.govern($1, $2, array['Systems', 'Safety'], false, 'test')`, [id, as('manager')]);
    return id;
  };

  beforeAll(async () => {
    server = await real();
    const c = await server.connect();
    await setUpTables(c);
    const password = randomBytes(12).toString('hex');
    await c.query(`create role ${as('icd_owner')} nologin; create role ${as('icd_members')} nologin;
      ${PEOPLE.map((x) => `create role ${as(x)} login password '${password}' in role ${as('icd_members')};`).join('\n')}`);
    await c.query(`begin; ${readFileSync(SQL, 'utf8').replace(/\bicd_(owner|members)\b/g, (x) => as(x))}; commit`);
    c.close();
    for (const x of PEOPLE) at[x] = await connect(server.at('', as(x)), password, { encryption: 'auto' });
    other = await governed();
    free = await project();
  }, 60_000);
  beforeEach(async () => {
    p = await governed();
    for (const [who, what, role] of [['ann', 'edit'], ['bob', 'edit'], ['rita', 'review', 'Systems'], ['rolf', 'review', 'Safety'], ['max', 'release'], ['eve', 'read']] as [Who, string, string?][]) expect(await right(who, what, role)).toMatchObject({ ok: true });
  });
  afterAll(async () => {
    if (!server) return;
    for (const c of Object.values(at)) c.close();
    const names = [...PEOPLE, 'icd_members', 'icd_owner'].map(as);
    await server.sql(`drop owned by ${names.join(', ')} cascade`);
    await server.sql(`drop role ${names.join(', ')}`);
    await server.stop();
  });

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
      expect((await server.sql('select icd_governed.canonical($1::json) as t', [text]))[0].t).toBe(canonical(JSON.parse(text)));
      expect((await server.sql('select icd_governed.checksum($1::json) as t', [text]))[0].t).toBe(checksum(JSON.parse(text)));
    }
  });

  describe('an editor', () => {
    it('cannot approve, release, change the rules or give rights', async () => {
      await commit('ann', 'c1');
      expect(await approve('bob', 'Systems')).toMatchObject({ ok: false, why: 'This account may not give this approval.' });
      expect(await release('bob', '2.4')).toMatchObject({ ok: false, why: 'This account may not release.' });
      expect(await call('bob', 'set_policy', p, ['Systems'], true, 'easier')).toMatchObject({ ok: false });
      expect(await call('bob', 'set_right', p, as('bob'), 'release', '', true, 'me')).toMatchObject({ ok: false });
      expect((await events('refused')).map((e) => [e.login, e.tried])).toEqual([[as('bob'), 'approve'], [as('bob'), 'release'], [as('bob'), 'policy'], [as('bob'), 'right']]);
    });

    it('changes the working copy with SQL, and nothing that is recorded', async () => {
      await commit('ann', 'c1');
      await approveAll();
      await release('max', '2.4');
      const kept = async () => {
        const all: unknown[] = [];
        for (const t of ['icd_workbench.history', 'icd_workbench.baselines', 'icd_workbench.approval_records', 'icd_workbench.dispositions', 'icd_workbench.project_parts', 'icd_governed.events', 'icd_governed.rights', 'icd_governed.projects']) all.push(await server.sql(`select x::text from ${t} x where project_id = $1 order by 1`, [p]));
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
          expect(await code(at[who].query(`truncate icd_governed.${t} cascade`))).toBe('42501');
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
        expect([sql, await code(at.ann.query(sql))]).toEqual([sql, '42501']);
      }
    });

    it('is not helped by tables and functions of their own with the same names', async () => {
      await at.ann.query(`create temp table rights as select ${p}::bigint as project_id, session_user::name as login, 'release'::text as what; create temp table projects (project_id bigint);
        create function pg_temp.sha256(bytea) returns bytea language sql as 'select ''\\x00''::bytea'; set search_path = pg_temp, icd_governed, pg_catalog`);
      expect(await release('ann', '9.9')).toMatchObject({ ok: false, why: 'This account may not release.' });
      await at.ann.query('reset search_path');
      expect(await problems()).toEqual([]);
    });

    it('is still held when given the rights to all tables, as the guide of today says, and by a role that may write anywhere', async () => {
      await server.sql(`grant insert, update, delete on all tables in schema icd_workbench to ${as('bob')}`);
      await server.sql(`grant pg_write_all_data to ${as('bob')}`);
      try {
        expect(await attempt('bob', `update icd_workbench.history set data = '{}' where project_id = $1`, [p])).toBe(0);
        expect(await attempt('bob', `update icd_governed.events set sum = ''`)).toBe(0);
        expect(await attempt('bob', `insert into icd_governed.rights values ($1, $2, 1, 'release')`, [p, as('bob')])).toBe('denied');
      } finally { await server.sql(`revoke pg_write_all_data from ${as('bob')}`); }
    });
  });

  it('refuses a commit that is not on the newest, or whose checksum is not that of the design', async () => {
    const design = JSON.stringify({ signals: [] });
    const good = { id: 'x', rev: 'x', design: checksum({ signals: [] }) };
    expect(await call('ann', 'commit', p, 7, JSON.stringify(good), design)).toMatchObject({ ok: false, why: 'Someone else committed first.' });
    expect(await call('ann', 'commit', p, 1, JSON.stringify({ ...good, design: checksum({}) }), design)).toMatchObject({ ok: false, why: expect.stringContaining('another checksum') });
    expect(await call('ann', 'commit', p, 1, null, null)).toMatchObject({ ok: false });
    expect(await call('eve', 'commit', p, 1, JSON.stringify(good), design)).toMatchObject({ ok: false });
  });

  describe('an approval', () => {
    it('is only for what was seen, and only in the role that was given', async () => {
      await commit('ann', 'c1');
      const s = await state();
      const seen = [s.commit_no, s.checksum, s.policy_no, s.decisions_no] as unknown[];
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
        ['decision', () => call('ann', 'decide', p, 'rule/x', '{"finding":"rule/x"}', 'is meant so')],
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
    const first = () => server.sql(`select data::text, position from icd_workbench.baselines where project_id = $1 and record = '2.4'`, [p]);
    const before = await first();
    await commit('ann', 'c2');
    await approveAll();
    expect(await release('max', ' 2.4 ')).toMatchObject({ ok: false, why: 'This label was used before.' });
    expect(await release('max', '2.5')).toMatchObject({ ok: true });
    expect(await first()).toEqual(before);
  });

  it('shows one project to nobody who has rights in another only', async () => {
    const tables = (await server.sql(`select c.relname as t from pg_class c where c.relnamespace = 'icd_workbench'::regnamespace and c.relkind in ('r', 'v') and c.relname <> 'meta'`)).map((r) => r.t as string);
    expect(tables.length).toBeGreaterThan(20);
    for (const t of tables) {
      const id = t === 'projects' ? 'id' : 'project_id';
      expect([t, await rows('ann', `select ${id} from icd_workbench.${t} where ${id} = $1 limit 1`, [other])]).toEqual([t, []]);
    }
    expect(await rows('ann', 'select from icd_governed.events where project_id = $1', [other])).toEqual([]);
    expect(await attempt('ann', `insert into icd_workbench.signals (project_id, record, position, data) values ($1, 'x', 1, '{}')`, [other])).toBe('denied');
    expect(await code(at.ann.query(`update icd_workbench.signals set project_id = $1 where project_id = $2`, [other, p]))).toBe('42501');
    expect(await call('ann', 'commit', other, 1, '{}', '{}')).toEqual({ ok: false, why: 'There is no such project for this account.' });
    expect(await call('ann', 'commit', 999999, 1, '{}', '{}')).toEqual({ ok: false, why: 'There is no such project for this account.' });
  });

  it('would show it through the views as they are now', async () => {
    await server.sql('alter view icd_workbench.ports reset (security_invoker)');
    try {
      expect(await rows('ann', 'select from icd_workbench.ports where project_id = $1 limit 1', [other])).toHaveLength(1);
      await commit('ann', 'c1');
      expect(await approve('rita', 'Systems')).toMatchObject({ ok: false, why: expect.stringContaining('View ports shows rows of every project.') });
    } finally { await server.sql('select icd_governed.protect()'); }
  });

  it('refuses approvals and releases while a protection is off', async () => {
    await commit('ann', 'c1');
    await approveAll();
    await server.sql('create table icd_workbench.later (project_id bigint)');
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: expect.stringContaining('Table later has no row security.') });
    await server.sql('drop table icd_workbench.later');
    await server.sql(`grant ${as('icd_owner')} to ${as('eve')}`);
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: expect.stringContaining('is above the rules') });
    await server.sql(`revoke ${as('icd_owner')} from ${as('eve')}`);
    expect(await release('max', '2.4')).toMatchObject({ ok: true });
  });

  it('gives no right to a new login with the name of an old one', async () => {
    await server.sql(`update icd_governed.rights set login_id = 1 where project_id = $1 and login = $2`, [p, as('max')]);
    expect(await rows('max', 'select from icd_workbench.projects where id = $1', [p])).toEqual([]);
    expect(await release('max', '2.4')).toMatchObject({ ok: false, why: 'There is no such project for this account.' });
  });

  it('lets a revocation win over a release that began before it', async () => {
    await commit('ann', 'c1');
    await approveAll();
    const s = await state();
    await at.max.query('begin isolation level repeatable read');
    await at.max.query('select 1 from icd_governed.projects');
    await call('rita', 'revoke_approval', p, (await events('approve')).find((e) => e.role === 'Systems')!.number, 'wait');
    expect(await code(at.max.query(`select icd_governed.release($1, $2, $3, $4, '2.4', '{}', '')`, [p, s.commit_no, s.checksum, s.policy_no]))).toBe('40001');
    await at.max.query('rollback');
    expect(await release('max', '2.4')).toMatchObject({ ok: false });
  });

  it('takes a change of the working copy from the workbench as it is today, and neither a commit nor a reader’s change', async () => {
    const [{ name }] = await server.sql('select name from icd_workbench.projects where id = $1', [p]);
    const open = (who: Who) => new PostgresRepository(name as string, { connect: async () => ({ query: (sql, values) => at[who].query(sql, values), close: () => {}, lost: false }), user: as(who) });
    const was = (await open('ann').load())!;
    const edited = { ...was.project, signals: was.project.signals.map((s, i) => (i ? s : { ...s, description: 'by ann' })) };
    const base = await open('ann').save(edited, was.revision);
    expect((await rows('eve', 'select saved_by from icd_workbench.projects where id = $1', [p]))[0].saved_by).toBe(as('ann'));
    await expect(open('ann').save({ ...edited, committed: { ...edited.committed!, signals: [] } }, base)).rejects.toThrow('Nothing was written.');
    // Nothing is written, but the message is wrong: a row that may not be changed cannot be locked either, and looks as if it were gone.
    await expect(open('eve').save({ ...edited, signals: edited.signals.slice(1) }, base)).rejects.toThrow('The stored project is no longer there.');
    expect((await open('ann').load())!.revision).toBe(base);
  });

  it('leaves a project without rules as it was', async () => {
    expect(await attempt('ann', `update icd_workbench.history set data = data where project_id = $1`, [free])).toBeGreaterThan(0);
    const s = postgresStorage(server);
    await at.ann.query('insert into icd_workbench.projects (name, format) values ($1, 2) returning id', [s.path]);
    expect(await attempt('ann', 'delete from icd_workbench.projects where name = $1', [s.path])).toBe(1);
  });

  describe('against an administrator', () => {
    const alter = async (sql: string, values: unknown[]) => {
      const c = await server.connect();
      try { await c.query('begin; set local session_replication_role = replica'); await c.query(sql, values); await c.query('commit'); } finally { c.close(); }
    };

    it('stops a change made by mistake', async () => {
      await commit('ann', 'c1');
      for (const t of ['icd_workbench.history', 'icd_workbench.baselines', 'icd_governed.events']) for (const sql of [`update ${t} set data = data where project_id = ${p}`, `delete from ${t} where project_id = ${p}`]) expect([sql, await code(server.sql(sql))]).toEqual([sql, '42501']);
      expect(await code(server.sql('truncate icd_governed.events'))).toBe('42501');
      expect(await code(server.sql(`delete from icd_workbench.projects where id = ${p}`))).not.toBe('done');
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
    await at.bob.query('begin');
    expect(await release('bob', '2.4')).toMatchObject({ ok: false });
    await at.bob.query('rollback');
    expect(await events('refused')).toEqual([]);
  });
});
