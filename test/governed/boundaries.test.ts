// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT, protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { hasReal, type Server } from '../postgresServer';
import { asText, catalogueOf } from './catalogue';
import { codeOf, PEOPLE, setting, type Answer, type Setting, type Who } from './setting';

/**
 * Each rule of the threat model (docs/design/governed-security.md), tried by somebody who wants past it, with SQL of their own. In every
 * form of the protection that a database can have: each one there is, and that of today when a database was brought up to it with a project inside.
 *
 * On the embedded engine too, where the name of a session stands for the proof of it (setting.ts), and on a real server where there is one.
 */

const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];
const FORMS: [string, number, boolean][] = [...Array.from({ length: PROTECTION_FORMAT }, (_, i): [string, number, boolean] => [`form ${i + 1}`, i + 1, false]), ...Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i): [string, number, boolean] => [`form ${PROTECTION_FORMAT}, brought up from form ${i + 1}`, i + 1, true])];
const inForm = (n: number) => (sql: string) => sql.replace(protectionForms(), () => protectionForms(n));

/** All that both schemas hold, row by row. Without what was refused, which an attempt may add to. */
async function held(s: Server, but = ['refused']): Promise<string[]> {
  const tables = (await s.sql(`select c.oid::regclass::text as t from pg_class c where c.relkind = 'r' and c.relnamespace in (select oid from pg_namespace where nspname in ('icd_workbench', 'icd_governed')) order by 1`)).map((r) => r.t as string);
  const all: string[] = [];
  for (const t of tables) if (!but.includes(t.split('.')[1])) all.push(...(await s.sql(`select x::text as x from ${t} x order by 1`)).map((r) => `${t} ${r.x as string}`));
  return all;
}

/** How a statement that must not reach anything can end: it finds no row, it is refused, or the number of a project is not for anybody to set. */
const OUT = ['done', '42501', '428C9'];
const FOUND = '{"errors":0,"warnings":0}';
const DECISION = JSON.stringify({ finding: 'rule/x', item: 'x', text: 'x', evidence: 'x', reason: 'is meant so', reviewer: 'x', date: '2026-01-01' });
const RECORDS = ['history', 'baselines', 'approval_records', 'dispositions'];
/** The end of a problem from form 3 on: by what, and what to do. */
const BY = (what: string) => `: ${what}. An administrator of the database takes that away, or gives this person a second account for work in the project.`;
/** What anybody may call, and what an account in icd_readers may. Everything else is for the protection itself, or for the administrator. */
const FOR_ALL = ['shut', 'standing'];
const FOR_READERS = ['approve', 'commit', 'counting', 'decide', 'may', 'problems', 'release', 'revoke_approval', 'set_policy', 'set_right', 'verify'];
/** The same from form 4 on. What an account may do with them is asked inside. */
const FOR_CHECKS = ['fitting_evidence', 'record_check', 'to_check'];

const everywhere = ENGINES.flatMap(([engine, inside]) => FORMS.map(([form, n, raised]) => ({ engine, inside, form, n, raised })));
describe.each(everywhere)('a governed project in $form, on $engine', ({ inside, n, raised }) => {
  let s: Setting;
  let p: number;
  let other: { id: number; name: string };
  const as = (who: string) => s.as(who);
  /** The outcome of a statement: "done", or the code of the error. Ends what it began. */
  const tryIt = async (who: Who, sql: string, values?: unknown[]) => { const code = await codeOf(s.at[who].query(sql, values)); if (code !== 'done') await s.at[who].query('rollback'); return code; };
  /** One call within a transaction, in which the account first takes the role of somebody else. */
  const withRole = async (who: Who, role: string, call: string) => {
    const results = (await s.at[who].query(`begin; set local role ${as(role)}; select ${call} as a; commit`)) as unknown as { rows: { a: Answer }[] }[];
    return results.flatMap((r) => r.rows)[0].a;
  };
  /** The superuser that made the server. Each other superuser gives and takes roles in its name. */
  const first = async () => (await s.server.sql('select rolname from pg_roles where oid = 10'))[0].rolname as string;
  const released = async (project: number, label: string) => {
    expect(await s.commit(project, 'ann', `c${label}`)).toMatchObject({ ok: true });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(project, who, role)).toMatchObject({ ok: true });
    expect(await s.release(project, 'max', label)).toMatchObject({ ok: true });
  };
  const sound = async (project = p, who: Who = 'manager') => [(await s.rows(who, 'select icd_governed.problems($1) as x', [project])).map((r) => r.x), (await s.rows(who, 'select icd_governed.verify($1) as x', [project])).map((r) => r.x)];

  beforeAll(async () => {
    s = await setting({ embedded: inside, change: inForm(n) });
    p = (await s.governed()).id;
    await s.usualRights(p);
    other = await s.governed();
    // In the other project the reviewers and the release manager are at work too, so that there is something to get at.
    await s.usualRights(other.id);
    await released(other.id, 'O1');
    expect(await s.commit(other.id, 'ann', 'cO2')).toMatchObject({ ok: true });
    expect(await s.approve(other.id, 'rita', 'Systems')).toMatchObject({ ok: true });
    for (const [who, what, role] of [['ann', 'edit'], ['bob', 'edit'], ['rita', 'review', 'Systems'], ['rolf', 'review', 'Safety'], ['max', 'release'], ['eve', 'read']] as [Who, string, string?][]) expect(await s.right(other.id, who, what, role, false)).toMatchObject({ ok: true });
    await released(p, '1');
    if (raised) {
      // Everything stays as it was, but for the event that says so.
      const before = (await held(s.server)).filter((x) => !/^icd_governed\.(meta|projects|tally) /.test(x));
      const standing = () => s.server.sql('select project_id, commit_no, revision, checksum, policy_no, required, self_approval, decisions_no from icd_governed.projects order by 1');
      const stood = await standing();
      await s.server.sql(s.own(protectionUpdateScript()));
      const after = (await held(s.server)).filter((x) => !/^icd_governed\.(meta|projects|tally) /.test(x));
      expect(after.filter((x) => !before.includes(x)).every((x) => x.startsWith('icd_governed.events ') && x.includes('protected'))).toBe(true);
      expect(before.filter((x) => !after.includes(x))).toEqual([]);
      expect(await standing()).toEqual(stood);
      // The commits here hold what is not in the working copy, and nobody wrote to that. So an administrator says whose the difference is. From form 3 on that is so before the update.
      if (n < 3) for (const project of [p, other.id]) { expect((await s.server.sql('select icd_governed.faults($1) as x', [project])).map((r) => r.x)).toEqual([expect.stringContaining('edits that nobody is noted for')]); await s.settle(project, ['bob']); }
    }
    expect((await s.server.sql('select format from icd_governed.meta'))[0].format).toBe(raised ? PROTECTION_FORMAT : n);
    expect(await sound()).toEqual([[], []]);
  }, 120_000);
  afterAll(() => s?.stop());

  it('keeps its records from every kind of statement, whoever sends it', async () => {
    const before = await held(s.server);
    const governed = ['meta', 'projects', 'rights', 'events', 'refused', 'contributors', ...(raised || n >= 3 ? ['tally'] : []), ...(raised || n >= 4 ? ['checkers', 'evidence'] : [])].map((t) => `icd_governed.${t}`);
    // Each table of the protection there is, so that a new one is included.
    expect((await catalogueOf(s.server, s.as)).tables.filter((t) => t.schema === 'icd_governed' && t.kind === 'table').map((t) => `icd_governed.${t.name}`).sort()).toEqual([...governed].sort());
    const refused = async () => (await s.server.sql('select x::text from icd_governed.refused x order by number')).length;
    const wasRefused = await refused();
    const some = 'position, data) select project_id, record, copy, position';
    const ways = [
      ...governed.flatMap((t) => [`delete from ${t}`, `update ${t} set ${t.endsWith('meta') ? 'format = 9' : t.endsWith('checkers') ? 'login = login' : 'project_id = project_id'}`, `truncate ${t} cascade`, `merge into ${t} t using (select 1) x on true when matched then delete`, `lock table ${t} in access exclusive mode`]),
      ...RECORDS.map((t) => `icd_workbench.${t}`).flatMap((t) => [`delete from ${t}`, `update ${t} set data = '{}'`, `update ${t} set position = 0, record = record || 'x'`, `truncate ${t}`, `merge into ${t} t using (select 1) x on true when matched then update set data = '{}'`,
        `insert into ${t} (project_id, record, copy, ${some}, '{}' from ${t} on conflict (project_id, record, copy) do update set data = excluded.data`, `insert into ${t} (project_id, record, ${some.replace('record, copy', `'forged' || record`)}, data from ${t}`]),
      `insert into icd_governed.events (project_id, number, data, previous, sum) values (${p}, 9999, '{"action":"approve"}', '', '')`,
      `insert into icd_governed.rights (project_id, login, login_id, what) select ${p}, rolname, oid, 'release' from pg_roles where rolname = session_user`,
      `insert into icd_governed.refused (project_id, at, login, login_id, tried, why) values (${p}, '', 'x', 1, 'x', 'x')`,
      `update icd_workbench.project_parts set value = '"9"' where name in ('committed', 'history', 'baselines', 'baseline', 'approvals', 'missingApprovals')`,
      `delete from icd_workbench.projects`, `truncate icd_workbench.projects cascade`,
      `select nextval('icd_governed.refused_number_seq')`, `select setval('icd_governed.refused_number_seq', 1)`,
    ];
    const attempts = async (who: Who, of = ways) => {
      const odd: string[] = [];
      for (const sql of of) {
        const got = await tryIt(who, sql.startsWith('lock') ? `begin; ${sql}; rollback` : sql);
        if (got !== 'done' && got !== '42501') odd.push(`${who}: ${sql}: ${got}`);
      }
      expect(odd).toEqual([]);
      expect(await held(s.server)).toEqual(before);
    };
    for (const who of PEOPLE) await attempts(who);
    // The rights to the tables are one barrier, and row security another: with the first one gone, the second holds.
    const right = `insert, update, delete on all tables in schema icd_governed, icd_workbench`;
    await s.server.sql(`grant ${right} to ${as('ann')}`);
    try { await attempts('ann', ways.filter((x) => !/^(truncate|lock)/.test(x))); } finally { await s.server.sql(`revoke ${right} from ${as('ann')}`); }
    // An administrator, whom neither rights nor row security hold, does not do it by mistake.
    for (const t of ['icd_workbench.history', 'icd_workbench.baselines', 'icd_workbench.approval_records', 'icd_governed.events', 'icd_governed.refused']) {
      for (const sql of [`delete from ${t} where project_id = ${p}`, `update ${t} set project_id = project_id where project_id = ${p}`, `truncate ${t}`]) {
        const some = sql.startsWith('truncate') || (await s.server.sql(`select 1 from ${t} where project_id = $1 limit 1`, [p])).length > 0;
        expect([sql, await codeOf(s.server.sql(sql))]).toEqual([sql, some ? '42501' : 'done']);
      }
    }
    expect(await held(s.server)).toEqual(before);
    // A direct statement leaves no refusal either: the list is only added to by the functions.
    expect(await refused()).toBe(wasRefused);
    expect(await sound()).toEqual([[], []]);
  }, 120_000);

  it('keeps them with row security alone, and with the triggers alone', async () => {
    const before = await held(s.server);
    const tables = [...RECORDS, 'project_parts'];
    const ways = [...RECORDS.flatMap((t) => [`delete from icd_workbench.${t}`, `update icd_workbench.${t} set data = '{}'`, `insert into icd_workbench.${t} (project_id, record, position, data) values (${p}, 'forged', 1, '{}')`]),
      `update icd_workbench.project_parts set value = '[]' where name = 'committed'`, `delete from icd_workbench.project_parts where name = 'approvals'`];
    const without: [string, string][] = [
      ['a policy that lets everybody write', tables.map((t) => `create policy more on icd_workbench.${t} for all using (true) with check (true)`).join('; ')],
      ['the triggers', tables.map((t) => `alter table icd_workbench.${t} disable trigger user`).join('; ')],
    ];
    for (const [what, sql] of without) {
      await s.server.sql(sql);
      try {
        for (const x of ways) expect([what, x, OUT.includes(await tryIt('ann', x))]).toEqual([what, x, true]);
        expect(await held(s.server)).toEqual(before);
        expect((await sound())[0]).not.toEqual([]);
      } finally {
        await s.server.sql(tables.map((t) => `alter table icd_workbench.${t} enable trigger user`).join('; '));
        await s.server.sql(tables.map((t) => `drop policy if exists more on icd_workbench.${t}`).join('; '));
      }
    }
    expect(await sound()).toEqual([[], []]);
  });

  it('goes by the account that signed in, also with the role of somebody else', async () => {
    const roles = ['rita', 'rolf', 'max', 'manager'];
    await s.server.sql(`grant ${roles.map(as).join(', ')} to ${as('bob')}; grant ${as('ann')} to ${as('eve')}`);
    try {
      expect(await s.commit(p, 'ann', 'roles')).toMatchObject({ ok: true });
      const now = await s.state(p);
      const seen = `${p}, ${now.commit_no}, '${now.checksum}', ${now.policy_no}`;
      const calls: [string, string][] = [
        ['rita', `icd_governed.approve(${seen}, ${now.decisions_no}, 'Systems')`], ['rolf', `icd_governed.approve(${seen}, ${now.decisions_no}, 'Safety')`],
        ['max', `icd_governed.release(${seen}, '9', '${FOUND}', 'test')`], ['manager', `icd_governed.set_right(${p}, '${as('bob')}', 'release', '', true, 'me')`],
        ['manager', `icd_governed.set_policy(${p}, array['Systems'], true, 'easier')`],
      ];
      const before = await held(s.server);
      for (const [role, call] of calls) {
        // The rights of a role are inherited without a word, and it can be taken on. Neither gives a right in the project.
        expect([call, (await s.rows('bob', `select ${call} as a`))[0].a]).toEqual([call, { ok: false, why: expect.stringContaining('This account may not') }]);
        expect([call, await withRole('bob', role, call)]).toEqual([call, { ok: false, why: expect.stringContaining('This account may not') }]);
      }
      expect(await held(s.server)).toEqual(before);
      // The refusals name who it was.
      const names = (await s.events(p, 'refused')).map((r) => r.login as string);
      expect(names.slice(-calls.length * 2)).toEqual(Array(calls.length * 2).fill(as('bob')));
      // Nor does somebody who only reads write with the role of an editor.
      expect(['done', '42501']).toContain(await tryIt('eve', `begin; set local role ${as('ann')}; update icd_workbench.signals set position = position + 1 where project_id = ${p}; commit`));
      expect((await withRole('eve', 'ann', `icd_governed.decide(${p}, 'rule/x', '${DECISION}', 'x')`)).ok).toBe(false);
      expect(await held(s.server)).toEqual(before);
    } finally { await s.server.sql(`revoke ${roles.map(as).join(', ')} from ${as('bob')}; revoke ${as('ann')} from ${as('eve')}`); }
  }, 60_000);

  it('gives no right to a group, and stops when somebody belongs to icd_owner by way of another role', async () => {
    for (const group of ['icd_members', 'icd_readers', 'icd_owner']) expect([group, await s.right(p, group as Who, 'release')]).toEqual([group, { ok: false, why: 'This account cannot have rights here.' }]);
    const [one, two] = [as('one'), as('two')];
    await s.server.sql(`create role ${one}; create role ${two}; grant ${as('icd_owner')} to ${one}; grant ${one} to ${two}; grant ${two} to ${as('eve')}`);
    try {
      expect((await sound())[0]).toEqual([`${as('eve')} has a right here and is above the rules${raised || n >= 3 ? BY(`it can take on the role ${as('icd_owner')} (${as('eve')} in ${two}, granted by ${await first()}; ${two} in ${one}, granted by ${await first()}; ${one} in ${as('icd_owner')}, granted by ${await first()}), which owns all that is protected; so can everybody else in the role ${two}`) : '.'}`]);
      expect(await s.commit(p, 'ann', 'group')).toMatchObject({ ok: true });
      expect(await s.approve(p, 'rita', 'Systems')).toMatchObject({ ok: false, why: expect.stringContaining('is above the rules') });
      expect(await s.release(p, 'max', '9')).toMatchObject({ ok: false, why: expect.stringContaining('is above the rules') });
      expect(await s.right(p, 'eve', 'edit')).toEqual({ ok: false, why: 'This account cannot have rights here.' });
    } finally { await s.server.sql(`drop role ${two}; drop role ${one}`); }
    expect((await sound())[0]).toEqual([]);
  });

  it('lets nobody of another project read, write or act in it', async () => {
    const before = await held(s.server, []);
    const now = await s.state(other.id);
    const approval = (await s.events(other.id, 'approve')).at(-1)!.number;
    // Each of them has the right to do just this in a project of their own.
    const acts: [Who, string, ...unknown[]][] = [
      ['ann', 'commit', other.id, now.commit_no, '{}', '{}'], ['ann', 'decide', other.id, 'rule/x', DECISION, 'x'], ['rita', 'approve', other.id, now.commit_no, now.checksum, now.policy_no, now.decisions_no, 'Systems'],
      ['rita', 'revoke_approval', other.id, approval, 'x'], ['max', 'release', other.id, now.commit_no, now.checksum, now.policy_no, '9', FOUND, 'test'],
    ];
    for (const [who, f, ...values] of acts) expect([f, await s.call(who, f, ...values)]).toEqual([f, { ok: false, why: 'There is no such project for this account.' }]);
    for (const who of ['ann', 'rita', 'max', 'eve'] as Who[]) {
      expect(await s.rows(who, 'select icd_governed.standing($1) as x', [other.name])).toEqual([{ x: null }]);
      expect(await sound(other.id, who)).toEqual([[], ['This account may not read the project.']]);
      expect(await s.rows(who, 'select * from icd_governed.counting($1)', [other.id])).toEqual([]);
    }
    const tables = (await catalogueOf(s.server, s.as)).tables.filter((t) => t.kind !== 'sequence' && t.name !== 'meta' && t.name !== 'checkers');
    expect(tables.length).toBeGreaterThan(25);
    for (const t of tables) {
      const [name, id] = [`${t.schema}.${t.name}`, t.schema === 'icd_workbench' && t.name === 'projects' ? 'id' : 'project_id'];
      for (const who of ['ann', 'max'] as Who[]) expect([name, await s.rows(who, `select 1 from ${name} where ${id} = $1`, [other.id]).catch((e) => e.code)]).toEqual([name, t.name === 'tally' ? '42501' : []]);
      if (t.kind !== 'table' || t.schema !== 'icd_workbench') continue;
      // Taken away, taken over, and pushed into it from the project of one's own.
      for (const sql of [`delete from ${name} where ${id} = ${other.id}`, `update ${name} set ${id} = ${p} where ${id} = ${other.id}`]) expect([sql, OUT.includes(await tryIt('ann', sql))]).toEqual([sql, true]);
      const push = `update ${name} set ${id} = ${other.id} where ${id} = ${p}`;
      const some = (await s.server.sql(`select count(*)::int as n from ${name} where ${id} = $1`, [p]))[0].n as number;
      const got = await tryIt('ann', push);
      // A record of one's own project is not even found by the statement. Anything else is, and is turned away.
      expect([push, got]).toEqual([push, t.name === 'projects' ? '428C9' : some && !RECORDS.includes(t.name) ? '42501' : expect.stringMatching(/^(done|42501)$/)]);
    }
    expect(await held(s.server, [])).toEqual(before);
  }, 60_000);

  it('takes no act back by its number in another project', async () => {
    const theirs = (await s.events(other.id, 'approve')).at(-1)!.number as number;
    // The manager may take back every approval here, and there is none by that number.
    const mine = (await s.server.sql('select max(number)::int as n from icd_governed.events where project_id = $1', [p]))[0].n as number;
    const free = mine + 1000;
    expect(await s.call('manager', 'revoke_approval', p, free, 'x')).toEqual({ ok: false, why: 'There is no such approval.' });
    const there = async () => (await held(s.server)).filter((x) => x.startsWith(`icd_governed.events (${other.id},`) || x.startsWith(`icd_governed.projects (${other.id},`));
    const before = await there();
    expect(before.length).toBeGreaterThan(theirs);
    await s.call('manager', 'revoke_approval', p, theirs, 'x');
    expect(await there()).toEqual(before);
  });

  it('lets nobody approve their own work, in none of the ways around it', async () => {
    await s.right(p, 'ann', 'review', 'Systems');
    const own = { ok: false, why: 'Nobody approves their own work in this project.' };
    expect(await s.commit(p, 'ann', 'own')).toMatchObject({ ok: true });
    await s.server.sql(`grant ${as('rolf')} to ${as('ann')}`);
    try {
      const now = await s.state(p);
      expect((await withRole('ann', 'rolf', `icd_governed.approve(${p}, ${now.commit_no}, '${now.checksum}', ${now.policy_no}, ${now.decisions_no}, 'Safety')`)).ok).toBe(false);
      // From form 4 on all approvals wait while somebody can take on the account of another one.
      if (raised || n >= 4) for (const [who, role] of [['ann', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(p, who, role)).toEqual({ ok: false, why: expect.stringContaining(`${as('ann')} can take on the account ${as('rolf')}`) });
      else expect(await s.approve(p, 'ann', 'Systems')).toEqual(own);
    } finally { await s.server.sql(`revoke ${as('rolf')} from ${as('ann')}`); }
    try {
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(own);
      // Edited with SQL, and committed by somebody else.
      expect(await s.attempt('ann', 'update icd_workbench.signals set data = data where project_id = $1', [p])).toBeGreaterThan(0);
      expect(await s.commit(p, 'bob', 'theirs')).toMatchObject({ ok: true });
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(own);
      // Given while the rules allowed it, it ends with that rule.
      expect(await s.call('manager', 'set_policy', p, ['Systems', 'Safety'], true, 'for now')).toMatchObject({ ok: true });
      expect(await s.approve(p, 'ann', 'Systems')).toMatchObject({ ok: true });
      expect(await s.approve(p, 'rolf', 'Safety')).toMatchObject({ ok: true });
      expect(await s.call('manager', 'set_policy', p, ['Systems', 'Safety'], false, 'no more')).toMatchObject({ ok: true });
      expect(await s.rows('eve', 'select * from icd_governed.counting($1)', [p])).toEqual([]);
      expect(await s.release(p, 'max', '9')).toEqual({ ok: false, why: 'These approvals are missing: Systems, Safety.' });
      expect(await s.approve(p, 'ann', 'Systems')).toEqual(own);
    } finally { await s.right(p, 'ann', 'review', 'Systems', false); }
  });

  it('opens to nobody a function that is not for them, nor a table to an account without a role', async () => {
    const zoe = as('zoe');
    await s.server.sql(`create role ${zoe} login`);
    try {
      const { functions, tables } = await catalogueOf(s.server, s.as);
      expect(functions.length).toBeGreaterThan(40);
      const may = async (who: string) => (await s.server.sql(`select distinct f.proname::text as f from pg_proc f where f.pronamespace = 'icd_governed'::regnamespace and has_function_privilege($1, f.oid, 'execute') order by 1`, [who])).map((r) => r.f);
      expect(await may(zoe)).toEqual(FOR_ALL);
      for (const who of PEOPLE) expect([who, await may(as(who))]).toEqual([who, [...FOR_ALL, ...FOR_READERS, ...(raised || n >= 4 ? FOR_CHECKS : [])].sort()]);
      for (const t of tables) {
        const rights = await s.server.sql(`select x as what from unnest('{SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER}'::text[]) x where ${t.kind === 'sequence' ? `x in ('SELECT', 'UPDATE') and has_sequence_privilege` : 'has_table_privilege'}($1, $2, x)`, [zoe, `${t.schema}.${t.name}`]);
        expect([t.name, rights.map((r) => r.what)]).toEqual([t.name, t.schema === 'icd_governed' && t.name === 'meta' ? ['SELECT'] : []]);
      }
      // The way past the rules that the server itself offers: a function that runs as its owner, with names that somebody else put first.
      for (const f of functions.filter((x) => x.definer)) expect([f.name, f.settings[0]]).toEqual([f.name, 'search_path=pg_catalog, pg_temp']);
    } finally { await s.server.sql(`drop role ${zoe}`); }
  });
});

describe.each(ENGINES.flatMap(([engine, inside]) => Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i) => ({ engine, inside, from: i + 1 }))))('an upgrade of the protection from form $from, on $engine', ({ inside, from }) => {
  let s: Setting;
  let admin: Connection;
  let id: number;
  const script = () => s.own(protectionUpdateScript());
  const run = async (on: Connection, sql: string) => { try { await on.query(sql); return 'done'; } catch (e) { await on.query('rollback'); return (e as Error).message; } };
  const all = async () => [asText(await catalogueOf(s.server, s.as)), ...(await held(s.server, []))];
  beforeAll(async () => {
    s = await setting({ embedded: inside, change: inForm(from) });
    admin = await s.server.connect();
    id = (await s.governed()).id;
    await s.usualRights(id);
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: true });
  }, 60_000);
  afterAll(async () => { admin?.close(); await s?.stop(); });

  const CHANGED = 'is not as it was set up';
  /** What somebody changed, how it is taken back, and what the script says. */
  const ways: [string, () => string, () => string, string][] = [
    ['a table has a column more', () => 'alter table icd_workbench.signals add column more integer', () => 'alter table icd_workbench.signals drop column more', CHANGED],
    ['a table has an index more', () => 'create index more on icd_workbench.history (record)', () => 'drop index icd_workbench.more', CHANGED],
    ['a condition of a table is gone', () => 'alter table icd_governed.rights drop constraint rights_what_check', () => `alter table icd_governed.rights add constraint rights_what_check ${condition}`, CHANGED],
    ['there is a table more', () => `create table icd_governed.more (x integer); alter table icd_governed.more owner to ${s.as('icd_owner')}`, () => 'drop table icd_governed.more', CHANGED],
    ['a function says something else', () => `create or replace function icd_governed.blank(t text) returns boolean language sql immutable set search_path = pg_catalog, pg_temp as 'select false'`, () => blank, CHANGED],
    ['a function has another path', () => 'alter function icd_governed.may(bigint, text, text) reset search_path', () => 'alter function icd_governed.may(bigint, text, text) set search_path = pg_catalog, pg_temp', CHANGED],
    ['a function runs as the caller', () => 'alter function icd_governed.shut(text) security invoker', () => 'alter function icd_governed.shut(text) security definer', CHANGED],
    ['an inner function is open to somebody', () => `grant execute on function icd_governed.record(bigint, text, json) to ${s.as('ann')}`, () => `revoke execute on function icd_governed.record(bigint, text, json) from ${s.as('ann')}`, CHANGED],
    ['a trigger is off', () => 'alter table icd_governed.events disable trigger keep', () => 'alter table icd_governed.events enable trigger keep', CHANGED],
    ['a policy more', () => 'create policy more on icd_workbench.history for all using (true)', () => 'drop policy more on icd_workbench.history', CHANGED],
    ['somebody may write a column of the protection', () => `grant insert (login) on icd_governed.rights to ${s.as('ann')}`, () => `revoke insert (login) on icd_governed.rights from ${s.as('ann')}`, CHANGED],
    ['a table belongs to somebody else', () => `alter table icd_workbench.history owner to ${s.as('ann')}`, () => `alter table icd_workbench.history owner to ${s.as('icd_owner')}`, 'icd_workbench.history belongs to'],
    ['a function belongs to somebody else', () => `alter function icd_governed.blank(text) owner to ${s.as('ann')}`, () => `alter function icd_governed.blank(text) owner to ${s.as('icd_owner')}`, 'icd_governed.blank(text) belongs to'],
    ['somebody belongs to icd_owner', () => `grant ${s.as('icd_owner')} to ${s.as('ann')}`, () => `revoke ${s.as('icd_owner')} from ${s.as('ann')}`, 'These accounts belong to'],
  ];
  let blank = '';
  let condition = '';
  it('is refused, and changes nothing, when anything is not as it was set up', async () => {
    blank = (await s.server.sql(`select pg_get_functiondef('icd_governed.blank(text)'::regprocedure) as x`))[0].x as string;
    condition = (await s.server.sql(`select pg_get_constraintdef(oid) as x from pg_constraint where conrelid = 'icd_governed.rights'::regclass and conname = 'rights_what_check'`))[0].x as string;
    const right = await all();
    for (const [what, spoil, mend, says] of ways) {
      await s.server.sql(spoil());
      const before = await all();
      const said = await run(admin, script());
      expect([what, said]).toEqual([what, expect.stringContaining(says)]);
      expect(said).toContain('Nothing was changed.');
      expect([what, await all()]).toEqual([what, before]);
      await s.server.sql(mend());
      // Put back by hand, it is what it was. Rights that were taken back leave no trace.
      expect([what, (await s.server.sql('select shape = icd_governed.shape() as x from icd_governed.meta'))[0].x]).toEqual([what, true]);
    }
    expect((await all()).slice(1)).toEqual(right.slice(1));
  }, 120_000);

  /** One statement after the other, as psql sends them. */
  const statements = (sql: string) => {
    const found: string[] = [];
    let one = '';
    for (const [part] of sql.matchAll(/\$(\w*)\$[^]*?\$\1\$|'(?:[^']|'')*'|--.*|[^]/g)) { one += part; if (part === ';') { found.push(one); one = ''; } }
    expect(one.trim()).toBe('');
    return found;
  };
  /** Runs all up to `cut` and then loses the connection: on a real server its process is ended, as when a computer goes off. */
  const cutOff = async (server: Server, list: string[], cut: number) => {
    const c = await server.connect();
    try {
      for (const sql of list.slice(0, cut)) await c.query(sql);
      if (inside) await c.query('rollback');
      else {
        const pid = (await c.query('select pg_backend_pid() as pid')).rows[0].pid;
        await server.sql('select pg_terminate_backend($1)', [pid]);
        await expect.poll(async () => (await server.sql('select count(*)::int as n from pg_stat_activity where pid = $1', [pid]))[0].n).toBe(0);
      }
    } finally { c.close(); }
  };

  it('leaves everything as it was when it is cut off after any of its statements, and the next one does it all', async () => {
    const list = statements(script());
    const [first, last] = [list.findIndex((x) => /\bbegin isolation level/.test(x)), list.length - 1];
    expect(list[last].trim()).toBe('commit;');
    expect(last - first).toBeGreaterThan(6);
    const before = await all();
    for (let cut = first + 1; cut <= last; cut++) {
      await cutOff(s.server, list, cut);
      expect([cut, await all()]).toEqual([cut, before]);
    }
    const could = await s.rows('eve', 'select role from icd_governed.counting($1)', [id]);
    expect(could).toEqual([{ role: 'Systems' }]);
    expect(await run(admin, script())).toBe('done');
    expect((await s.server.sql('select format from icd_governed.meta'))[0].format).toBe(PROTECTION_FORMAT);
    expect(await s.rows('eve', 'select role from icd_governed.counting($1)', [id])).toEqual(could);
    if (from < 3) await s.settle(id, ['bob']);
    for (const f of ['problems', 'verify']) expect([f, await s.rows('eve', `select icd_governed.${f}($1) as x`, [id])]).toEqual([f, []]);
    expect(await run(admin, script())).toContain('up to date already. Nothing was changed.');
  }, 120_000);

  it('is the same with a new installation', async () => {
    const bare = await setting({ embedded: inside, change: () => 'select 1; create role icd_members; create role icd_readers', before: async (c) => { await setUpTables(c); } });
    try {
      const list = statements(bare.own(protectionScript()));
      const last = list.length - 1;
      const state = async () => [asText(await catalogueOf(bare.server, bare.as)), ...(await held(bare.server))];
      const before = await state();
      // After the roles, after the comparison of the tables, in between, before protect(), and before the end.
      const marks = ['create schema icd_governed;', 'drop schema icd_expected cascade;', 'create function icd_governed.shapes()', 'create function icd_governed.release(', 'select icd_governed.protect();', 'commit;'].map((x) => list.findIndex((y) => y.includes(x)));
      expect(marks.every((x) => x > 0)).toBe(true);
      for (const cut of [...marks, last]) {
        await cutOff(bare.server, list, cut);
        expect([cut, await state()]).toEqual([cut, before]);
      }
      const c = await bare.server.connect();
      try { expect(await run(c, bare.own(protectionScript()))).toBe('done'); expect(await run(c, bare.own(protectionScript()))).toContain('has the protection already'); } finally { c.close(); }
    } finally { await bare.stop(); }
  }, 120_000);
});
