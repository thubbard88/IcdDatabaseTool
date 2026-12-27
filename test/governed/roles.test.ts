// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moveOverScript, protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../../src/storage/postgresProtection';
import { hasReal } from '../postgresServer';
import { postgresRepository } from '../present';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS } from '../../src/storage/protection/rolesAndRights';
import { commandsOn } from '../postgresTools';
import { releasable } from '../releaseFixture';
import { EMPTY } from '../../src/storage/repository';
import { FORM } from '../../src/core/stored/names';
import { checksum } from '../../src/core/sha256';
import { connect } from '../../src/storage/postgresDriver';
import { codeOf, setting, type Setting } from './setting';

/**
 * What form 3 of the protection looks at beside the account itself (#391): roles that it may take on, by however many steps, rights to
 * settings, rights to the tables of the protection, and what the server itself keeps. In a new installation, and after an update from each
 * form before. On the embedded engine too, and on a real server where there is one.
 */

const inForm = (n: number) => (sql: string) => sql.replace(protectionForms(), () => protectionForms(n));
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];
const EARLIER = Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i) => i + 1);
/** Form 3 is the first that counts edits, and that needs the numbers of projects from the server. */
const BEFORE_3 = EARLIER.filter((n) => n < 3);
/** What a server from PostgreSQL 16 on keeps for administrators beside those: what it logs and measures, how it writes to disk, and help for whoever develops it. */
const HARMLESS = new Set(`allow_in_place_tablespaces backtrace_functions commit_delay composite_type_mismatch compute_query_id deadlock_timeout debug_copy_parse_plan_trees debug_deadlocks debug_discard_caches
  debug_raw_expression_coverage_test debug_write_read_parse_plan_trees event_triggers ignore_checksum_failure jit_dump_bitcode lc_messages lo_compat_privileges log_btree_build_stats log_duration log_error_verbosity log_executor_stats
  log_lock_failures log_lock_waits log_min_duration_sample log_min_duration_statement log_min_error_statement log_min_messages log_parameter_max_length log_parser_stats log_planner_stats log_replication_commands log_statement
  log_statement_sample_rate log_statement_stats log_temp_files log_transaction_sample_rate max_stack_depth plpgsql.variable_conflict temp_file_limit timing_clock_source trace_lock_oidmin trace_lock_table trace_locks trace_lwlocks trace_userlocks
  track_activities track_cost_delay_timing track_counts track_functions track_io_timing track_wal_io_timing update_process_title wal_compression wal_consistency_checking wal_debug wal_init_zero wal_recycle zero_damaged_pages`.split(/\s+/));
/** What docs/database.md says of it, and the block of SQL there with something in it. */
const doc = readFileSync(join(__dirname, '../../docs/database.md'), 'utf8').split('### Bring the protection up to date')[1].split('\n## ')[0];
/** The statements of docs/operations.md that show the rights an administrator would give, and give them. */
const [SHOW, GIVE] = commandsOn('operations.md', 'sql').filter((x) => x.includes('given'));
const inDoc = (has: string) => [...doc.matchAll(/```sql\n([^]*?)```/g)].map((m) => m[1]).find((x) => x.includes(has))!;
const TO_DO = 'An administrator of the database takes that';

/** `give` and `take` go to the server as an administrator. `role` is a role of its own that is there while it is tried. */
interface Way { what: string; give: string; take: string; says: string; from?: number; inside?: true }

describe.each(ENGINES.flatMap(([engine, inside]) => [PROTECTION_FORMAT, ...EARLIER].map((n) => ({ engine, inside, n, how: n === PROTECTION_FORMAT ? 'a new installation' : `an update from form ${n}` }))))('after $how, on $engine', ({ inside, n }) => {
  let s: Setting;
  let p: number;
  let version: number;
  /** The superuser that made the server. Each other superuser gives and takes roles in its name. */
  let first: string;
  /** What is said of a role that ann comes by, by each step on the way: the first is the one she was given. */
  const by = (...steps: string[]) => `it can take on the role ${steps.at(-1)} (${steps.map((x, i) => `${i ? steps[i - 1] : as('ann')} in ${x}, granted by ${first}`).join('; ')}), which `;
  const as = (who: string) => s.as(who);
  const problems = async (project = p) => (await s.rows('eve', 'select icd_governed.problems($1) as x', [project])).map((r) => r.x as string);
  const faults = async (project = p) => (await s.server.sql('select icd_governed.faults($1) as x', [project])).map((r) => r.x as string);
  const counting = async () => (await s.rows('eve', 'select role from icd_governed.counting($1) order by 1', [p])).map((r) => r.role);

  beforeAll(async () => {
    s = await setting({ embedded: inside, change: inForm(n) });
    p = (await s.governed(releasable())).id;
    await s.usualRights(p);
    first = (await s.server.sql('select rolname from pg_roles where oid = 10'))[0].rolname as string;
    if (n < PROTECTION_FORMAT) await s.server.sql(s.own(protectionUpdateScript()));
    version = Number((await s.server.sql(`select current_setting('server_version_num')::int as v`))[0].v);
    expect(await s.commit(p, 'ann', 'c1')).toMatchObject({ ok: true });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(p, who, role)).toMatchObject({ ok: true });
    expect([await problems(), await faults()]).toEqual([[], []]);
  }, 120_000);
  afterAll(() => s?.stop());

  /** Approvals and releases wait, and nothing else does. Afterwards all is as it was. */
  const stops = async ({ what, give, take, says }: Way) => {
    const ann = as('ann');
    await s.server.sql(give);
    try {
      const found = await problems();
      expect([what, found.some((x) => x.startsWith(`${ann} has a right here and is above the rules: `) && x.includes(says) && x.includes(TO_DO))]).toEqual([what, true]);
      expect([what, await faults()]).toEqual([what, found]);
      expect([what, await s.approve(p, 'rita', 'Systems')]).toEqual([what, { ok: false, why: expect.stringContaining(says) }]);
      expect([what, await s.release(p, 'max', '1')]).toEqual([what, { ok: false, why: expect.stringContaining(says) }]);
      expect([what, await s.right(p, 'ann', 'read')]).toEqual([what, { ok: false, why: 'This account cannot have rights here.' }]);
      // Neither reading nor editing waits, and an approval that counts goes on counting.
      expect([what, await s.attempt('ann', 'update icd_workbench.signals set data = data where project_id = $1', [p])]).toEqual([what, expect.any(Number)]);
      expect([what, (await s.rows('ann', 'select 1 from icd_workbench.signals where project_id = $1 limit 1', [p])).length]).toEqual([what, 1]);
      expect([what, await counting()]).toEqual([what, ['Safety', 'Systems']]);
    } finally { await s.server.sql(take); }
    expect([what, await problems()]).toEqual([what, []]);
  };

  it('finds what a role holds that an account may take on, by however many steps', async () => {
    const [ann, one, two] = [as('ann'), as('one'), as('two')];
    const drop = `drop owned by ${one}, ${two}; drop role ${one}, ${two}`;
    const roles = (attribute: string, how = '') => `create role ${one} ${attribute}; create role ${two}; grant ${one} to ${two} ${how}; grant ${two} to ${ann} ${how}`;
    for (const [attribute, says] of [['superuser', 'is a superuser'], ['bypassrls', 'is not held by row security'], ['createrole', 'can make and change accounts'], ['replication', 'can copy the whole server']]) {
      await stops({ what: attribute, give: roles(attribute), take: drop, says: `${by(two, one)}${says}; so can everybody else in the role ${two}` });
    }
    for (const how of ['with inherit false, set true', 'with inherit true, set false', 'with inherit false, set false, admin true']) {
      await stops({ what: how, give: roles('superuser', how), take: drop, says: `${by(two, one)}is a superuser` });
    }
    // The account itself, as before.
    await stops({ what: 'itself', give: `alter role ${ann} createrole`, take: `alter role ${ann} nocreaterole`, says: 'above the rules: it can make and change accounts' });
    // A role that holds nothing of the kind is nobody's concern, nor is a right to a harmless setting.
    await s.server.sql(`${roles('nologin')}; grant set on parameter log_min_duration_statement to ${one}`);
    try { expect(await problems()).toEqual([]); } finally { await s.server.sql(`revoke set on parameter log_min_duration_statement from ${one}; ${drop}`); }
  }, 60_000);

  it('finds the roles of the server that lead past the rules, also by way of another role', async () => {
    const [ann, one] = [as('ann'), as('one')];
    const ways: [string, string, number?][] = [['pg_execute_server_program', 'can run programs'], ['pg_write_server_files', 'can write files'], ['pg_read_server_files', 'can read files'],
      ['pg_create_subscription', 'can have the server write what another server sends'], ['pg_maintain', 'can lock and rebuild', 170000], ['pg_write_all_data', 'can write to every table'], ['pg_read_all_data', 'can read every table, also where the server keeps passwords']];
    for (const [role, says, from = 0] of ways) {
      if (version < from) continue;
      await stops({ what: role, give: `create role ${one}; grant ${role} to ${one}; grant ${one} to ${ann}`, take: `drop role ${one}`, says: `${by(one, role)}${says}` });
      await stops({ what: role, give: `grant ${role} to ${ann}`, take: `revoke ${role} from ${ann}`, says });
    }
    const [{ db, owner }] = await s.server.sql('select current_database() as db, pg_get_userbyid(datdba) as owner from pg_database where datname = current_database()');
    await stops({ what: 'owner of the database', give: `create role ${one}; grant ${one} to ${ann}; alter database ${db} owner to ${one}`, take: `alter database ${db} owner to "${owner}"; drop role ${one}`, says: `${by(one)}owns this database` });
  }, 60_000);

  it('finds rights to settings, and settings that somebody works with', async () => {
    const [ann, one] = [as('ann'), as('one')];
    const all: Way[] = [
      { what: 'a setting', give: `grant set on parameter session_replication_role to ${ann}`, take: `revoke set on parameter session_replication_role from ${ann}`, says: 'it may set session_replication_role.' },
      { what: 'by a role', give: `create role ${one}; grant ${one} to ${ann} with inherit false; grant set on parameter session_replication_role to ${one}`, take: `revoke set on parameter session_replication_role from ${one}; drop role ${one}`, says: `${by(one)}may set session_replication_role` },
      { what: 'what is loaded', give: `grant set on parameter session_preload_libraries to ${ann}`, take: `revoke set on parameter session_preload_libraries from ${ann}`, says: 'may set session_preload_libraries' },
      { what: 'for the server', give: `grant alter system on parameter work_mem to ${ann}`, take: `revoke alter system on parameter work_mem from ${ann}`, says: 'may set work_mem for the whole server' },
      // Rights to settings belong to the whole server, where other tests are at work.
      { what: 'everybody', give: 'grant set on parameter session_replication_role to public', take: 'revoke set on parameter session_replication_role from public', says: 'as everybody may', inside: true },
      { what: 'its own setting', give: `alter role ${ann} set session_replication_role = replica`, take: `alter role ${ann} reset session_replication_role`, says: 'which switches the triggers off' },
    ];
    for (const way of all) if (inside || !way.inside) await stops(way);
    // Whoever approves in a session without the triggers is told so.
    const c = await s.server.connect();
    try {
      await c.query('set session_replication_role = replica');
      expect((await c.query('select icd_governed.faults($1) as x', [p])).rows.map((r) => r.x)).toEqual([expect.stringContaining('The triggers do not run in this session')]);
    } finally { await c.query('reset session_replication_role'); c.close(); }
  }, 60_000);

  it('finds a right to write the tables of the protection, whoever has it, and takes it away', async () => {
    const [ann, one] = [as('ann'), as('one')];
    const script = () => s.own(moveOverScript({ project: 'none', manager: as('manager'), required: ['Systems'], selfApproval: false, reason: 'r', check: true }));
    await s.server.sql(`create role ${one}`);
    try {
      for (const [table, right, whom, name] of [['icd_governed.rights', 'insert', ann, ann], ['icd_governed.events', 'update', one, one], ['icd_governed.contributors', 'delete', 'public', 'Everybody'], ['icd_workbench.meta', 'update', one, one]]) {
        await s.server.sql(`grant ${right} on ${table} to ${whom}`);
        const what = [table, right, name];
        const says = `${name} may write to ${table}, which is for the protection alone. ${TO_DO} right away.`;
        expect([what, await problems()]).toEqual([what, expect.arrayContaining([says, expect.stringContaining('is not as it was set up')])]);
        expect([what, await s.release(p, 'max', '1')]).toEqual([what, { ok: false, why: expect.stringContaining(says) }]);
        const c = await s.server.connect();
        try { await expect(c.query(script())).rejects.toThrow('is not as it was set up'); await c.query('rollback'); } finally { c.close(); }
        // Taken back by hand it is what it was, and so it is after protect().
        await s.server.sql(`revoke ${right} on ${table} from ${whom}`);
        expect([what, await problems()]).toEqual([what, []]);
        await s.server.sql(`grant ${right} on ${table} to ${whom}`);
        await s.server.sql('select icd_governed.protect()');
        expect([what, await problems()]).toEqual([what, []]);
      }
    } finally { await s.server.sql(`drop owned by ${one}; drop role ${one}`); }
  }, 60_000);

  it('finds rights to what the server keeps, and to what it calls its own', async () => {
    const [ann, owner] = [as('ann'), as('icd_owner')];
    await stops({ what: 'passwords', give: `grant select (rolpassword) on pg_catalog.pg_authid to ${ann}`, take: `revoke select (rolpassword) on pg_catalog.pg_authid from ${ann}`, says: 'it may read pg_authid' });
    const one = as('one');
    // The role that holds it is named, also where the account inherits from it.
    await stops({ what: 'passwords by a role', give: `create role ${one}; grant ${one} to ${ann}; grant select on pg_catalog.pg_shadow to ${one}`, take: `drop owned by ${one}; drop role ${one}`, says: `${by(one)}may read pg_shadow` });
    await stops({ what: 'a table by a role', give: `create role ${one}; grant ${one} to ${ann}; grant insert on icd_governed.rights to ${one}`, take: `drop owned by ${one}; drop role ${one}`, says: `${by(one)}may write to icd_governed.rights` });
    await stops({ what: 'files', give: `grant execute on function pg_catalog.lo_export(oid, text) to ${ann}`, take: `revoke execute on function pg_catalog.lo_export(oid, text) from ${ann}`, says: 'it may call lo_export(oid,text)' });
    for (const [give, take, says] of [
      [`grant create on schema pg_catalog to ${ann}`, `revoke create on schema pg_catalog from ${ann}`, 'can add to the schema pg_catalog'],
      [`create function pg_catalog.icd_test_only() returns integer language sql as 'select 1'; alter function pg_catalog.icd_test_only() owner to ${ann}`, 'drop function pg_catalog.icd_test_only()', `belongs to ${ann}, who is no superuser`],
      [`alter role ${owner} bypassrls`, `alter role ${owner} nobypassrls`, 'has rights that it must not have'],
      ['alter table icd_governed.events enable replica trigger keep', 'alter table icd_governed.events enable trigger keep', 'is switched off in ordinary sessions'],
      [`alter table icd_workbench.signals owner to ${ann}`, `alter table icd_workbench.signals owner to ${owner}`, 'Table signals does not belong to'],
      [`alter schema icd_governed owner to ${ann}`, `alter schema icd_governed owner to ${owner}`, 'Schema icd_governed does not belong to'],
      [`alter function icd_governed.blank(text) owner to ${ann}`, `alter function icd_governed.blank(text) owner to ${owner}`, 'is not as it was set up'],
    ]) {
      await s.server.sql(give);
      try {
        expect([give, await problems()]).toEqual([give, expect.arrayContaining([expect.stringContaining(says)])]);
        expect([give, await s.release(p, 'max', '1')]).toEqual([give, { ok: false, why: expect.stringContaining(says) }]);
      } finally { await s.server.sql(take); }
      expect([give, await problems()]).toEqual([give, []]);
    }
  }, 60_000);

  it('goes through every setting that a server keeps for administrators', async () => {
    const there = (await s.server.sql(`select name from pg_settings where context = 'superuser' order by 1`)).map((r) => r.name as string);
    // One that is new to this list is looked at first: does it switch off triggers, or say what code is loaded or run?
    expect(there.filter((x) => !SETTINGS.includes(x) && !HARMLESS.has(x))).toEqual([]);
    for (const x of SETTINGS.filter((x) => there.includes(x) || x.includes('.'))) await stops({ what: x, give: `grant set on parameter ${x} to ${as('ann')}`, take: `revoke set on parameter ${x} from ${as('ann')}`, says: `it may set ${x}.` });
  }, 60_000);

  it('names who gave a role or a right, and what an administrator does about each takes it away', async () => {
    const [{ db }] = await s.server.sql('select quote_ident(current_database()) as db');
    const mine = (sql: string) => sql.replace(/\b(ann|carl|team|dba_group|icd_readers)\b/g, (x) => as(x)).replace(/\bdatabase icd\b/g, `database ${db}`);
    const byCarl = (grant: string) => `set role carl; ${grant}; reset role`;
    // What is wrong, what is said of it, and the command as it is in the document. `inside`: where other tests are at work on the same server it would hold for them.
    const cases: { give: string; says: string; command: string; inside?: true }[] = [
      { give: 'grant dba_group to ann', says: `(ann in dba_group, granted by ${first})`, command: 'revoke dba_group from ann;' },
      { give: 'grant dba_group to team; grant team to ann', says: `(ann in team, granted by ${first}; team in dba_group, granted by ${first}), which is a superuser; so can everybody else in the role team.`, command: 'revoke team from ann;' },
      { give: 'grant dba_group to team; grant team to ann', says: `team in dba_group, granted by ${first}`, command: 'revoke dba_group from team;' },
      // Nobody but a superuser gives the role of one.
      { give: `alter role dba_group nosuperuser createrole; grant dba_group to carl with admin option; ${byCarl('grant dba_group to ann')}`, says: '(ann in dba_group, granted by carl)', command: 'revoke dba_group from ann granted by carl;' },
      { give: 'grant pg_read_all_data to icd_readers', says: 'can read every table, also where the server keeps passwords; so can everybody else in the role icd_members', command: 'revoke pg_read_all_data from icd_readers;' },
      { give: 'grant set on parameter session_replication_role to ann', says: 'it may set session_replication_role.', command: 'revoke set on parameter session_replication_role from ann;' },
      { give: 'grant alter system on parameter work_mem to ann', says: 'it may set work_mem for the whole server.', command: 'revoke alter system on parameter work_mem from ann;' },
      { give: 'grant all on parameter session_replication_role to ann', says: 'may set session_replication_role', command: 'revoke all on parameter session_replication_role from ann;' },
      { give: 'grant set on parameter session_replication_role to public', says: 'as everybody may', command: 'revoke set on parameter session_replication_role from public;', inside: true },
      { give: `grant set on parameter session_replication_role to carl with grant option; ${byCarl('grant set on parameter session_replication_role to ann')}`, says: 'it may set session_replication_role, granted by carl.', command: 'revoke all on parameter session_replication_role from carl cascade;' },
      { give: 'alter role ann set session_replication_role = replica', says: 'set for this account.', command: 'alter role ann reset session_replication_role;' },
      { give: 'alter role ann in database icd set session_replication_role = replica', says: 'set for this account in this database.', command: 'alter role ann in database icd reset session_replication_role;' },
      { give: 'alter database icd set session_replication_role = replica', says: 'set for every account in this database.', command: 'alter database icd reset session_replication_role;' },
      { give: 'alter role all set session_replication_role = replica', says: 'set for every account.', command: 'alter role all reset session_replication_role;', inside: true },
      { give: 'grant all on icd_governed.rights to ann', says: 'ann may write to icd_governed.rights, which is for the protection alone.', command: 'revoke all on icd_governed.rights from ann;' },
      { give: `grant usage on schema icd_governed to carl; grant all on icd_governed.rights to carl with grant option; ${byCarl('grant all on icd_governed.rights to ann')}`, says: 'which is for the protection alone, granted by carl.', command: 'revoke all on icd_governed.rights from carl cascade;' },
      { give: 'grant all on pg_catalog.pg_authid to ann', says: 'it may read pg_authid', command: 'revoke all on pg_catalog.pg_authid from ann;' },
      { give: 'grant select (rolpassword) on pg_catalog.pg_authid to ann', says: 'it may read pg_authid', command: 'revoke all on pg_catalog.pg_authid from ann;' },
      { give: 'alter role carl login; grant ann to carl', says: `carl can take on the account ann, which has a right here (carl in ann, granted by ${first}).`, command: 'revoke ann from carl;' },
      { give: 'grant execute on function pg_catalog.pg_read_file(text) to ann', says: 'it may call pg_read_file(text)', command: 'revoke all on function pg_catalog.pg_read_file(text) from ann;' },
    ];
    for (const { give, says, command, inside: alone } of cases) {
      expect([command, doc.includes(`\`${command}\``)]).toEqual([command, true]);
      if (alone && !inside) continue;
      await s.server.sql(mine('create role carl; create role team; create role dba_group superuser'));
      try {
        await s.server.sql(mine(give));
        expect([command, (await problems()).some((x) => x.includes(mine(says).replaceAll('icd_members', as('icd_members'))))]).toEqual([command, true]);
        await s.server.sql(mine(command));
        expect([command, await problems(), await faults()]).toEqual([command, [], []]);
      } finally { await s.server.sql(mine('drop owned by carl, team; drop role carl; drop role team; drop role dba_group')); }
    }
    // Each command in the table was tried.
    const rows = doc.split('\n').filter((x) => x.startsWith('| ') && /`(revoke|alter)/.test(x));
    const tried = new Set(cases.map((x) => x.command));
    expect(rows.length).toBeGreaterThan(4);
    expect(rows.flatMap((x) => [...x.matchAll(/`((?:revoke|alter) [^`]*;)`/g)].map((m) => m[1])).filter((x) => !tried.has(x))).toEqual([]);
  }, 120_000);

  it('has a commit wait while the working copy holds edits that nobody is noted for, until an administrator says whose they may be', async () => {
    const { id, name } = await s.governed(releasable());
    await s.usualRights(id);
    const WAITS = 'edits that nobody is noted for';
    const [ann, edit] = [as('ann'), `update icd_workbench.signals set data = jsonb_set(data::jsonb, '{description}', '"by nobody"')::json where project_id = ${id} and position = (select min(position) from icd_workbench.signals where project_id = ${id})`];
    const without = (sql: string) => s.at.ann.query(`begin; set local session_replication_role = replica; ${sql}; commit`);
    const contributors = async () => (await s.server.sql('select login::text as x from icd_governed.contributors where project_id = $1 order by 1', [id])).map((r) => r.x);

    // An edit as any other is counted, whatever the statement.
    for (const sql of [`update icd_workbench.signals set position = position + 1 where project_id = ${id}`, `insert into icd_workbench.signals (project_id, record, copy, position, data) select project_id, record, copy + 1, position, data from icd_workbench.signals where project_id = ${id}`,
      `insert into icd_workbench.signals (project_id, record, copy, position, data) select project_id, record, copy, position, data from icd_workbench.signals where project_id = ${id} on conflict (project_id, record, copy) do update set position = excluded.position - 1`,
      `delete from icd_workbench.signals where project_id = ${id} and copy = 1`, `update icd_workbench.project_parts set value = value where project_id = ${id} and name = 'samplingMethods'`]) {
      expect([sql, await codeOf(s.at.ann.query(sql))]).toEqual([sql, 'done']);
      expect([sql, await faults(id)]).toEqual([sql, []]);
    }
    expect(await contributors()).toEqual([ann]);
    // A commit that holds all of it leaves nobody noted.
    const committed = async (who: 'ann' | 'bob', rev: string) => {
      const design = (await s.server.sql('select icd_governed.working($1) as x', [id]))[0].x as Record<string, unknown>;
      const { commit_no } = await s.state(id);
      const record = { id: rev, rev, format: FORM, message: rev, design: checksum(design), changes: [{ path: ['signals', 'x', 'description'], before: 'a', after: 'b' }] };
      return s.call(who, 'commit', id, commit_no, JSON.stringify(record), JSON.stringify(design));
    };
    expect(await committed('ann', 'k1')).toMatchObject({ ok: true });
    expect([await contributors(), await faults(id)]).toEqual([[], []]);

    // Edits of every kind past the triggers. Taken back to the letter they leave no trace.
    await s.server.sql(`grant set on parameter session_replication_role to ${ann}`);
    for (const [there, back] of [[edit, `update icd_workbench.signals x set data = k.data from kept k where x.project_id = k.project_id and x.record = k.record and x.copy = k.copy`],
      [`delete from icd_workbench.signals where project_id = ${id}`, `insert into icd_workbench.signals (project_id, record, copy, position, data) select project_id, record, copy, position, data from kept`],
      [`update icd_workbench.signals set position = -position where project_id = ${id}`, `update icd_workbench.signals set position = -position where project_id = ${id}`],
      [`update icd_workbench.projects set name = name || 'x' where id = ${id}`, `update icd_workbench.projects set name = left(name, -1) where id = ${id}`]]) {
      await s.server.sql(`drop table if exists public.kept; create table public.kept as select * from icd_workbench.signals where project_id = ${id}; grant select on public.kept to ${ann}`);
      const how = (sql: string) => without(sql.replaceAll(/\bkept\b/g, 'public.kept'));
      await how(there);
      expect([there, await faults(id)]).toEqual([there, expect.arrayContaining([expect.stringContaining(`${WAITS}, `)])]);
      await how(back);
      expect([there, (await faults(id)).filter((x) => x.includes(WAITS))]).toEqual([there, []]);
    }
    await s.server.sql('drop table public.kept');
    await without(`update icd_workbench.projects set format = format - 1000 where id = ${id}`);
    expect(await faults(id)).toEqual(expect.arrayContaining([expect.stringContaining('The number of the form of this project was set back')]));
    await s.server.sql('update icd_workbench.projects set format = format + 1000 where id = $1', [id]);

    // The right is gone again, and the edit stays.
    const open = inside ? undefined : await s.session('ann');
    await open?.query('set session_replication_role = replica');
    if (!open) await without(edit);
    await s.server.sql(`revoke set on parameter session_replication_role from ${ann}`);
    // A session that is open goes on with what it has set.
    if (open) {
      await open.query(edit);
      await s.server.sql(inDoc('pg_terminate_backend').replace("'ann'", `'${ann}'`));
      expect(await codeOf(open.query('select 1'))).not.toBe('done');
      open.close();
      s.at.ann.close();
      s.at.ann = await s.session('ann');
      expect(await codeOf(s.at.ann.query('set session_replication_role = replica'))).toBe('42501');
    }
    expect([await contributors(), await problems(id)]).toEqual([[], [expect.stringContaining(`select icd_governed.settle(${id}, `)]]);
    expect(await committed('bob', 'k2')).toMatchObject({ ok: false, why: expect.stringContaining(WAITS) });
    expect(await s.approve(id, 'rita', 'Systems')).toMatchObject({ ok: false, why: expect.stringContaining(WAITS) });
    // Another edit of the same record does not cover it, and all other work goes on.
    expect(await s.attempt('bob', 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id])).toBeGreaterThan(0);
    expect(await problems(id)).toHaveLength(1);
    expect((await s.rows('eve', 'select 1 from icd_workbench.signals where project_id = $1 limit 1', [id])).length).toBe(1);

    // An administrator settles it, and nobody else.
    for (const who of ['ann', 'manager'] as const) expect(await codeOf(s.at[who].query('select icd_governed.settle($1, $2, $3)', [id, [as('rita')], 'x']))).toBe('42501');
    expect(await codeOf(s.at.ann.query('select * from icd_governed.tally'))).toBe('42501');
    await expect(s.settle(id, [])).rejects.toThrow('Name each account');
    await expect(s.settle(id, ['ann'], ' ')).rejects.toThrow('give a reason');
    await expect(s.settle(id, ['ann', 'nobody'])).rejects.toThrow(`There is no account ${as('nobody')}`);
    expect(await problems(id)).toHaveLength(1);
    await s.server.sql(inDoc('icd_governed.settle').replace(`'ann'`, `'${ann}'`).replace(`'Demo'`, `'${name}'`));
    expect([await contributors(), await problems(id)]).toEqual([[ann, as('bob')], []]);
    expect(await s.events(id, 'settled')).toMatchObject([{ reason: 'Could work without triggers from 1 to 3 March', accounts: [{ login: ann }] }]);
    await expect(s.settle(id)).rejects.toThrow('There is nothing to settle');

    // The commit of somebody else names her as an author, so she does not approve it.
    expect(await committed('bob', 'k2')).toMatchObject({ ok: true });
    expect((await s.events(id, 'commit')).at(-1)!.authors.map((x: { login: string }) => x.login).sort()).toEqual([ann, as('bob')]);
    expect(await s.right(id, 'ann', 'review', 'Systems')).toMatchObject({ ok: true });
    expect(await s.approve(id, 'ann', 'Systems')).toMatchObject({ ok: false, why: 'Nobody approves their own work in this project.' });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(id, who, role)).toMatchObject({ ok: true });
    // A release writes the label of the next one itself.
    const now = await s.state(id);
    expect(await s.call('max', 'release', id, now.commit_no, now.checksum, now.policy_no, '1', '{"errors":0,"warnings":0}', 'test', '2')).toMatchObject({ ok: true });
    expect([await problems(id), (await s.rows('eve', 'select icd_governed.verify($1) as x', [id])).map((r) => r.x)]).toEqual([[], []]);
  }, 60_000);

  it('has the same sum over the protection after a restore, and another one after a change', async () => {
    const shape = async () => (await s.server.sql('select icd_governed.shape() as x, shape from icd_governed.meta'))[0];
    const { shape: kept } = await shape();
    // What a restore leaves: each view made from what the server wrote, and no list of rights where they are those by default.
    const views = await s.server.sql(`select c.oid::regclass::text as name, pg_get_viewdef(c.oid) as text from pg_class c where c.relkind = 'v' and c.relnamespace = 'icd_workbench'::regnamespace`);
    for (const { name, text } of views) await s.server.sql(`create or replace view ${name} with (security_invoker = true) as ${text}`);
    const [{ text }] = await s.server.sql(`select pg_get_functiondef('icd_governed.standing(text)'::regprocedure) as text`);
    const again = `drop function icd_governed.standing(text); ${text}; alter function icd_governed.standing(text) owner to ${as('icd_owner')}`;
    await s.server.sql(again);
    expect((await s.server.sql(`select proacl from pg_proc where oid = 'icd_governed.standing(text)'::regprocedure`))[0].proacl).toBeNull();
    expect((await shape()).x).toBe(kept);
    expect(await problems()).toEqual([]);
    for (const [change, back] of [[`grant execute on function icd_governed.faults(bigint) to ${as('icd_readers')}`, `revoke execute on function icd_governed.faults(bigint) from ${as('icd_readers')}`],
      ['revoke execute on function icd_governed.standing(text) from public', 'grant execute on function icd_governed.standing(text) to public'],
      ['alter view icd_workbench.routing rename column role to other', 'alter view icd_workbench.routing rename column other to role']]) {
      await s.server.sql(change);
      expect([change, (await shape()).x === kept]).toEqual([change, false]);
      await s.server.sql(back);
      expect([change, (await shape()).x === kept]).toEqual([change, true]);
    }
  });

  it('leaves no right from what things made later would get by themselves', async () => {
    const rights = async () => s.server.sql(`select c.oid::regclass::text as name, c.relacl::text as acl from pg_class c where c.relnamespace in ('icd_workbench'::regnamespace, 'icd_governed'::regnamespace) and c.relkind in ('r', 'v', 'S') order by 1`);
    const before = await rights();
    const later = (verb: string, on = 'to') => `alter default privileges in schema icd_governed, icd_workbench ${verb} all on tables ${on} ${as('ann')}; alter default privileges in schema icd_governed ${verb} execute on functions ${on} ${as('ann')}`;
    await s.server.sql(later('grant'));
    try {
      await s.server.sql(`create table icd_governed.later (project_id bigint); create function icd_governed.later() returns integer language sql as 'select 1'; select icd_governed.protect()`);
      expect((await s.server.sql(`select has_table_privilege($1, 'icd_governed.later', 'INSERT, UPDATE, DELETE, TRUNCATE') as t, has_function_privilege($1, 'icd_governed.later()', 'EXECUTE') as f`, [as('ann')]))[0]).toEqual({ t: false, f: false });
      await s.server.sql('drop table icd_governed.later; drop function icd_governed.later()');
    } finally { await s.server.sql(later('revoke', 'from')); }
    await s.server.sql('select icd_governed.protect()');
    expect(await rights()).toEqual(before);
    expect(await problems()).toEqual([]);
  });

  it('shows the faults to an administrator, and to no user', async () => {
    expect(await codeOf(s.at.eve.query('select icd_governed.faults($1)', [p]))).toBe('42501');
    expect(await codeOf(s.at.manager.query('select icd_governed.above_by(1)'))).toBe('42501');
  });

  it('does not say which numbers are those of governed projects', async () => {
    const hidden = (await s.governed()).id;
    const removed = (await s.project()).id;
    const last = (await s.governed()).id;
    const plain = await s.project();
    await s.server.sql('delete from icd_workbench.projects where id = $1', [removed]);
    const closed = async (wanted: string, id: number) => (await s.rows('ann', 'select $2::bigint <@ icd_governed.shut($1) as x', [wanted, id]))[0].x;
    for (const wanted of ['read', 'edit', 'none']) for (const id of [hidden, removed, last]) expect([wanted, id, await closed(wanted, id)]).toEqual([wanted, id, true]);
    for (const wanted of ['read', 'edit', 'none']) expect([wanted, await closed(wanted, p), await closed(wanted, plain.id)]).toEqual([wanted, wanted === 'none', false]);
    // A row for either is turned away in the same way.
    const put = (id: number) => codeOf(s.at.ann.query(`insert into icd_workbench.signals (project_id, record, position, data) values ($1, 'x', 1, '{}')`, [id]));
    expect([await put(hidden), await put(removed)]).toEqual(['42501', '42501']);

    // Whoever makes a project goes on as before: it gets a higher number, is there at once, and all of it can be written.
    const open = (name: string) => postgresRepository(name, { connect: async () => ({ query: (sql, values) => s.at.ann.query(sql, values), close: () => {}, lost: false }), user: as('ann') });
    const name = `made by ann ${n}`;
    const revision = await open(name).save(releasable(), EMPTY);
    expect((await open(name).load())!.revision).toBe(revision);
    expect(await s.attempt('ann', `update icd_workbench.history set data = data where project_id = (select id from icd_workbench.projects where name = '${name}')`)).toBeGreaterThan(0);
    expect(await s.attempt('ann', 'update icd_workbench.history set data = data where project_id = $1', [p])).toBe(0);
    expect(await s.attempt('ann', `delete from icd_workbench.projects where name = '${name}'`)).toBe(1);
  }, 60_000);

  it('closes nothing where no project is governed, and governs none with a number that the server did not give', async () => {
    const other = await setting({ embedded: true });
    try {
      expect((await other.rows('ann', `select icd_governed.shut('read')::text as x`))[0].x).toBe('{}');
      await other.server.sql(`insert into icd_workbench.projects (id, name, format) overriding system value values (9223372036854775807, 'far', 5)`);
      await other.governed();
      expect((await other.rows('ann', 'select name from icd_workbench.projects')).map((r) => r.name)).toEqual(['far']);
      await expect(other.server.sql(`select icd_governed.govern(9223372036854775807, $1, array['Systems'], false, 'r')`, [other.as('manager')])).rejects.toThrow('does not come from the server');
    } finally { await other.stop(); }
  }, 60_000);

  it('says to an administrator by what an account cannot be the project manager', async () => {
    const [ann, one] = [as('ann'), as('one')];
    const { id } = await s.project();
    await s.server.sql(`create role ${one} superuser; grant ${one} to ${ann}`);
    try { await expect(s.server.sql(`select icd_governed.govern($1, $2, array['Systems'], false, 'r')`, [id, ann])).rejects.toThrow(`is above the rules: ${by(one)}is a superuser.`); } finally { await s.server.sql(`drop role ${one}`); }
  });

  it('releases on the approvals that stood all the while', async () => {
    expect(await counting()).toEqual(['Safety', 'Systems']);
    expect(await s.release(p, 'max', '1')).toMatchObject({ ok: true });
    expect((await s.rows('eve', 'select icd_governed.verify($1) as x', [p])).map((r) => r.x)).toEqual([]);
  });
});

describe.each(ENGINES.map(([engine, inside]) => ({ engine, inside })))('who wrote what is not released yet, on $engine', ({ inside }) => {
  const OWN = { ok: false, why: 'Nobody approves their own work in this project.' };
  const NOT_KNOWN = { ok: false, why: expect.stringContaining('It is not known who ') };
  /** A project with a commit of ann's, and what the tests do in it. `extra`: names that are used beside the usual ones. */
  const begin = async (from = PROTECTION_FORMAT) => {
    const s = await setting({ embedded: inside, change: inForm(from) });
    const { id, name } = await s.governed(releasable());
    await s.usualRights(id);
    const extra = ['anna', 'robert', 'zoe'].map(s.as);
    const sql = s.server.sql;
    const first = async (text: string, values?: unknown[]) => Object.values((await sql(text, values))[0])[0];
    /** By name, also with an account that came later. */
    const act = async (who: string, f: string, ...values: unknown[]) => {
      const text = `select icd_governed.${f}(${values.map((_, i) => `$${i + 1}`)}) as a`;
      if (!inside) { const c = await connect(s.server.at('', s.as(who)), s.password, { encryption: 'auto' }); try { return (await c.query(text, values)).rows[0].a; } finally { c.close(); } }
      await sql(`set session authorization ${s.as(who)}`);
      try { return (await sql(text, values))[0].a; } finally { await sql(`set session authorization ${s.server.at('').user}`); }
    };
    return {
      s, id, name, sql, act,
      own: (who: string) => first('select icd_governed.is_author($1, (select oid from pg_roles where rolname = $2))', [id, s.as(who)]),
      faults: async () => (await sql('select icd_governed.faults($1) as x', [id])).map((r) => r.x as string),
      approve: async (who: string, role: string) => { const n = await s.state(id); return act(who, 'approve', id, n.commit_no, n.checksum, n.policy_no, n.decisions_no, role); },
      right: (who: string, what: string, role = '', give = true) => act('manager', 'set_right', id, s.as(who), what, role, give, 'test'),
      /** The recorded name and number, whose account it is, and with nobody those who are other people. */
      say: (who: string, number: number, is: string | null, others?: string[], reason = 'Moved') => sql('select * from icd_governed.confirm($1, $2)', [JSON.stringify([{ name: s.as(who), number, is: is && s.as(is), ...(others && { others: others.map(s.as) }) }]), reason]),
      number: async (who: string) => Number(await first('select oid::bigint::int from pg_roles where rolname = $1', [s.as(who)])),
      /** The step of the guide for rights, with who is who. */
      give: async (people: Record<string, string>) => {
        const was = JSON.stringify(Object.fromEntries(Object.entries(people).map(([a, b]) => [s.as(a), s.as(b)])));
        const c = await s.server.connect();
        try { await c.query(SHOW.replace('{"mia": "mia"}', was)); await c.query(GIVE); } catch (e) { await c.query('rollback'); throw e; } finally { c.close(); }
      },
      /** The accounts are gone, and others are made: as on another server, each has another number. */
      anew: async (gone: string[], made: string[]) => {
        for (const x of gone) await sql(`drop owned by ${s.as(x)}; drop role ${s.as(x)}`);
        for (const x of made) await sql(`create role ${s.as(x)} login password '${s.password}' in role ${s.as('icd_members')}`);
      },
      end: async () => {
        const there = (await sql('select rolname::text as n from pg_roles where rolname = any ($1::text[])', [extra])).map((r) => r.n);
        if (there.length) await sql(`drop owned by ${there.join(', ')}; drop role ${there.join(', ')}`);
        await s.stop();
      },
    };
  };
  type Begun = Awaited<ReturnType<typeof begin>>;
  const run = async (work: (t: Begun) => Promise<void>, from?: number) => { const t = await begin(from); try { await work(t); } catch (e) { await t.sql('rollback'); await t.end().catch(() => {}); throw e; } await t.end(); };
  const EVERYBODY = ['manager', 'ann', 'bob', 'rita', 'rolf', 'max', 'eve'];
  const same = Object.fromEntries(EVERYBODY.map((x) => [x, x]));

  it.each([PROTECTION_FORMAT, ...EARLIER])('asks once after a new name, and has nothing but approvals wait, with a commit of form %i', (from) => run(async ({ s, id, name, sql, own, number, faults, approve, right, say, act }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const n = await number('ann');
    await sql(`alter role ${s.as('ann')} rename to ${s.as('anna')}`);
    for (const [what, role] of [['edit', ''], ['review', 'Safety']]) expect(await right('anna', what, role)).toMatchObject({ ok: true });
    expect(await right('ann', 'edit', '', false)).toMatchObject({ ok: true });
    if (from < PROTECTION_FORMAT) {
      await sql(s.own(protectionUpdateScript()));
      // Edits that nobody is noted for are another matter.
      if (from < 3) await s.settle(id, ['bob']);
    }
    // Who has the name and the number is said, and concluded from neither.
    expect(await faults()).toEqual([expect.stringContaining(`It is not known who ${s.as('ann')} with the number ${n} is here, an author of what is not released yet. Nobody here has the name ${s.as('ann')}, and the number ${n} belongs to ${s.as('anna')}.`)]);
    // The form of an answer, and no answer that could be copied.
    expect((await faults())[0]).toContain(`[{"name" : "${s.as('ann')}", "number" : ${n}, "is" : "..."}]`);
    expect((await faults())[0]).not.toMatch(/others|null/);
    await expect(say('ann', n, '...')).rejects.toThrow('There is no account');
    for (const [who, role] of [['anna', 'Safety'], ['rita', 'Systems']]) expect(await approve(who, role)).toMatchObject(NOT_KNOWN);
    expect(await act('eve', 'may', id, 'read')).toBe(true);
    expect(await s.attempt('bob', 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id])).toBeGreaterThan(0);
    expect(await s.commit(id, 'bob', 'c2')).toMatchObject({ ok: true });
    // Whoever may approve their own work needs nobody to know.
    const seen = async () => (await sql('select policy_no from icd_governed.projects where project_id = $1', [id]))[0].policy_no;
    expect(await act('manager', 'set_policy', id, '{Systems,Safety}', true, 'test', null, await seen())).toMatchObject({ ok: true });
    expect(await faults()).toEqual([]);
    expect(await act('manager', 'set_policy', id, '{Systems,Safety}', false, 'test', null, await seen())).toMatchObject({ ok: true });
    await expect(say('ann', n, null)).rejects.toThrow(`${s.as('anna')} for ${s.as('ann')} with the number ${n}. Name it`);
    expect(await say('ann', n, 'anna')).toEqual([{ project: name, authors_before: s.as('bob'), authors_after: `${s.as('anna')}, ${s.as('bob')}` }]);
    expect([await faults(), await own('anna'), await approve('anna', 'Safety')]).toEqual([[], true, OWN]);
    expect(await approve('rita', 'Systems')).toMatchObject({ ok: true });
    expect((await s.rows('eve', 'select icd_governed.verify($1) as x', [id])).map((r) => r.x)).toEqual([]);
  }, from), 60_000);

  it('refuses what is no answer, and is not for users', () => run(async ({ s, id, sql, number, say }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const [n, before] = [await number('ann'), (await s.state(id) as unknown as { events: number }).events];
    const ann = s.as('ann');
    for (const bad of [{}, [], [1], null, 'ann', [{ name: ann, is: null }], [{ name: ann, number: 'x', is: null }], [{ name: ann, number: 1.5, is: null }], [{ name: ann, number: n }], [{ name: ann, number: n, is: 1 }], [{ name: ann, number: n, is: null, others: ann }], [{ name: ann, number: n, is: null, others: [1] }], [{ name: ann, number: n, is: ann, others: [] }]]) {
      await expect(sql('select icd_governed.confirm($1, $2)', [JSON.stringify(bad), 'x']), JSON.stringify(bad)).rejects.toThrow('Give a list with');
    }
    await expect(sql('select icd_governed.confirm($1, $2)', [JSON.stringify([{ name: ann, number: n, is: ann }, { name: ann, number: n, is: s.as('bob') }]), 'x'])).rejects.toThrow('Say one thing of each');
    await expect(say('ann', n, 'nobody')).rejects.toThrow(`There is no account ${s.as('nobody')} here`);
    await expect(say('ann', n + 1, 'ann')).rejects.toThrow('No project has this author');
    await expect(say('ann', n, 'ann', undefined, ' ')).rejects.toThrow('Give a reason');
    expect((await s.state(id) as unknown as { events: number }).events).toBe(before);
    expect(await codeOf(s.at.manager.query(`select * from icd_governed.confirm('[]', 'x')`))).toBe('42501');
  }), 60_000);

  it('takes for an answer that nobody has an account any more, as long as nobody else comes to the name or the number', () => run(async ({ s, id, sql, own, number, faults, approve, say, anew, act }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const n = await number('ann');
    await anew(['ann'], ['ann']);
    expect(await act('manager', 'set_right', id, s.as('ann'), 'edit', '', false, 'another person')).toMatchObject({ ok: true });
    await expect(say('ann', n, null)).rejects.toThrow('or in "others" when it is somebody else');
    await say('ann', n, null, ['ann']);
    expect((await s.events(id, 'confirmed'))[0].accounts).toEqual([{ login: s.as('ann'), loginId: n, to: null, toId: null, others: [{ login: s.as('ann'), loginId: await number('ann') }] }]);
    expect([await faults(), await own('ann')]).toEqual([[], false]);
    expect(await approve('rita', 'Systems')).toMatchObject({ ok: true });
    await anew(['ann'], ['ann']);
    expect(await faults()).toEqual([expect.stringContaining(`${s.as('ann')} with the number ${n} is here`)]);
    // It was the same person after all. That is one more event, and the first stays.
    await say('ann', n, 'ann');
    expect([await faults(), await own('ann'), (await s.events(id, 'confirmed')).length]).toEqual([[], true, 2]);
    // A wrong answer is changed, and whoever was named first goes on counting.
    await sql(`create role ${s.as('zoe')} login`);
    await say('ann', n, 'zoe');
    expect([await own('ann'), await own('zoe')]).toEqual([true, true]);
  }), 60_000);

  it('asks for each of two people who had one name, and one answer is not that of the other', () => run(async ({ s, id, own, number, faults, approve, right, say, anew }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const first = await number('ann');
    await anew(['ann'], ['ann']);
    const second = await number('ann');
    expect(await right('ann', 'edit')).toMatchObject({ ok: true });
    // The second one wrote something too.
    await s.server.sql('insert into icd_governed.contributors (project_id, login_id, login) values ($1, $2, $3)', [id, second, s.as('ann')]);
    expect(await s.commit(id, 'bob', 'c2')).toMatchObject({ ok: true });
    await anew(['ann'], ['anna', 'zoe']);
    expect(await right('ann', 'edit', '', false)).toMatchObject({ ok: true });
    // In the order of the texts: 101155 before 99708.
    expect((await faults()).sort()).toEqual([first, second].map(String).sort().map((n) => expect.stringContaining(`${s.as('ann')} with the number ${n} is here`)));
    await say('ann', first, 'anna');
    expect(await faults()).toEqual([expect.stringContaining(`${s.as('ann')} with the number ${second} is here`)]);
    expect(await right('zoe', 'review', 'Safety')).toMatchObject({ ok: true });
    expect(await approve('zoe', 'Safety')).toMatchObject(NOT_KNOWN);
    await say('ann', second, 'zoe');
    expect([await faults(), await own('anna'), await own('zoe'), await approve('zoe', 'Safety')]).toEqual([[], true, true, OWN]);
  }), 60_000);

  it('does not take an old answer for what somebody else with that name and number writes later', () => run(async ({ s, id, sql, own, number, faults, approve, right, say, act }) => {
    const [ann, anna, zoe] = ['ann', 'anna', 'zoe'].map(s.as);
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const n = await number('ann');
    await sql(`alter role ${ann} rename to ${anna}`);
    await say('ann', n, 'anna');
    expect(await right('ann', 'edit', '', false)).toMatchObject({ ok: true });
    for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']]) expect(await approve(who, role)).toMatchObject({ ok: true });
    expect(await s.release(id, 'max', '1')).toMatchObject({ ok: true });
    // The account goes to somebody else, under the name of before. A commit, and then an edit that somebody else commits.
    for (const how of ['commit', 'edit'] as const) {
      await sql(`alter role ${how === 'commit' ? anna : zoe} rename to ${ann}`);
      for (const x of ['zoe', 'ann']) if ((await sql('select 1 from icd_governed.rights where login = $1', [s.as(x)])).length) for (const [what, role] of [['edit', ''], ['review', 'Safety']]) await right(x, what, role, false);
      expect(await right('ann', 'edit')).toMatchObject({ ok: true });
      if (how === 'edit') expect(await s.attempt('ann', 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id])).toBeGreaterThan(0);
      expect(await s.commit(id, how === 'edit' ? 'bob' : 'ann', how)).toMatchObject({ ok: true });
      await sql(`alter role ${ann} rename to ${zoe}`);
      expect(await right('ann', 'edit', '', false)).toMatchObject({ ok: true });
      expect(await right('zoe', 'review', 'Safety')).toMatchObject({ ok: true });
      expect((await faults()).filter((x) => x.includes(`${ann} with the number ${n} is here`))).toHaveLength(1);
      expect(await approve('zoe', 'Safety')).toMatchObject(NOT_KNOWN);
      await say('ann', n, 'zoe');
      expect([how, await own('zoe'), await approve('zoe', 'Safety')]).toEqual([how, true, OWN]);
    }
    // The answer goes on counting for the same edits in a later commit.
    expect(await s.commit(id, 'bob', 'later')).toMatchObject({ ok: true });
    expect([await faults(), await own('zoe')]).toEqual([[], true]);
    expect(await act('eve', 'may', id, 'read')).toBe(true);
  }), 60_000);

  it.each([['edit', PROTECTION_FORMAT], ['commit', PROTECTION_FORMAT], ['settle', PROTECTION_FORMAT], ['edit', 2], ['settle', 1]] as const)('keeps an author who was named for edits, when somebody else with that name and number has a new %s (from form %i)', (how, from) => run(async ({ s, id, sql, own, number, faults, approve, right, say }) => {
    const [ann, anna, zoe] = ['ann', 'anna', 'zoe'].map(s.as);
    const edit = (who: 'ann' | 'bob') => s.attempt(who, 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id]);
    expect(await edit('ann')).toBeGreaterThan(0);
    if (from < PROTECTION_FORMAT) await sql(s.own(protectionUpdateScript()));
    const n = await number('ann');
    await sql(`alter role ${ann} rename to ${anna}`);
    await say('ann', n, 'anna');
    // The old account goes, so that somebody else can have the name and the number.
    await sql(`create role ${zoe} login password '${s.password}' in role ${s.as('icd_members')}`);
    if (!inside) return;
    const free = await number('zoe');
    const m = async (who: string, to: number) => { await sql('update pg_auth_members set member = $2::oid where member = $1::oid', [await number(who), to]); await sql('update pg_authid set oid = $2::oid where rolname = $1', [s.as(who), to]); };
    await m('anna', 800001);
    await m('zoe', n);
    await sql(`alter role ${zoe} rename to ${ann}`);
    expect((await sql('select login, id::int from icd_governed.strangers($1, true)', [id]))).toEqual([{ login: anna, id: n }]);
    await say('anna', n, 'anna');
    expect(await right('ann', 'edit')).toMatchObject({ ok: true });
    if (how === 'edit') expect(await edit('ann')).toBeGreaterThan(0);
    if (how === 'settle') {
      const c = await s.server.connect();
      try { await c.query('begin; set local session_replication_role = replica'); await c.query('update icd_workbench.signals set position = position + 1 where project_id = $1', [id]); await c.query('commit'); } finally { c.close(); }
      await s.settle(id, ['ann']);
    }
    expect(await s.commit(id, how === 'commit' ? 'ann' : 'bob', 'c1')).toMatchObject({ ok: true });
    const authors = async () => Promise.all(['anna', 'ann', 'rita'].map(own));
    expect(await authors()).toEqual([true, true, false]);
    // Whoever has the name now gets another one: that is asked, and both go on counting.
    await sql(`alter role ${ann} rename to ${zoe}`);
    expect((await faults()).filter((x) => x.includes('It is not known'))).toEqual([expect.stringContaining(`${ann} with the number ${n} is here`)]);
    await say('ann', n, 'zoe');
    expect([await own('anna'), await own('zoe'), await own('rita')]).toEqual([true, true, false]);
    expect(await right('ann', 'edit', '', false)).toMatchObject({ ok: true });
    for (const x of ['anna', 'zoe']) { expect(await right(x, 'review', 'Safety')).toMatchObject({ ok: true }); expect([x, await approve(x, 'Safety')]).toEqual([x, OWN]); }
    expect(free).not.toBe(n);
  }, from), 60_000);

  it.each(EARLIER)('keeps those who are noted for edits through the update from form %i', (from) => run(async ({ s, id, sql, own, number, faults }) => {
    expect(await s.attempt('ann', 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id])).toBeGreaterThan(0);
    const noted = () => sql('select login::text, login_id::bigint::int as id from icd_governed.contributors where project_id = $1', [id]);
    const before = await noted();
    expect(before).toEqual([{ login: s.as('ann'), id: await number('ann') }]);
    await sql(s.own(protectionUpdateScript()));
    expect([await noted(), await faults()]).toEqual([before, []]);
    expect(await s.commit(id, 'bob', 'c1')).toMatchObject({ ok: true });
    expect([await own('ann'), await own('bob'), await own('rita')]).toEqual([true, true, false]);
    // One more edit of the same person is the same note.
    expect(await s.attempt('ann', 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id])).toBeGreaterThan(0);
    expect(await noted()).toEqual(before);
  }, from), 60_000);

  it('has swapped names, and the number of somebody else, count for nobody by themselves', () => run(async ({ s, id, sql, own, number, faults, approve, right, say, give }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const n = await number('ann');
    const [ann, bob, zoe] = ['ann', 'bob', 'zoe'].map(s.as);
    await sql(`alter role ${ann} rename to ${zoe}; alter role ${bob} rename to ${ann}; alter role ${zoe} rename to ${bob}`);
    await give({ ann: 'bob', bob: 'ann' });
    expect(await faults()).toEqual([expect.stringContaining(`The name ${ann} has the number ${await number('ann')} here, and the number ${n} belongs to ${bob}.`)]);
    await say('ann', n, 'bob');
    for (const x of ['ann', 'bob']) expect(await right(x, 'review', 'Safety')).toMatchObject({ ok: true });
    expect([await own('bob'), await own('ann'), await approve('bob', 'Safety')]).toEqual([true, false, OWN]);
    expect(await approve('ann', 'Safety')).toMatchObject({ ok: true });
  }), 60_000);

  it('asks again after a second move, and gives the rights of a manager to another name', () => run(async ({ s, id, own, number, faults, approve, right, say, anew, give }) => {
    expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
    const n = await number('ann');
    await anew(EVERYBODY, ['zoe', 'robert', 'rita']);
    const events = async () => Number((await s.state(id) as unknown as { events: number }).events);
    const before = await events();
    await expect(give({ manager: 'nobody' })).rejects.toThrow('There is no such right or account');
    await expect(give({ nobody: 'zoe' })).rejects.toThrow('There is no such right or account');
    expect(await events()).toBe(before);
    await give({ manager: 'zoe' });
    expect((await s.events(id, 'right')).at(-1)).toMatchObject({ to: s.as('zoe'), right: 'manage', given: true });
    expect((await s.events(id, 'right')).at(-2)).toMatchObject({ to: s.as('manager'), right: 'manage', given: false });
    expect(await events()).toBe(before + 2);
    await say('ann', n, 'robert');
    const second = await number('robert');
    expect(await own('robert')).toBe(true);
    await anew(['zoe', 'robert', 'rita'], ['manager', 'anna', 'rita']);
    await give({ zoe: 'manager' });
    expect((await faults()).filter((x) => x.includes('It is not known'))).toEqual([expect.stringContaining(`${s.as('robert')} with the number ${second} is here`)]);
    await say('robert', second, 'anna');
    for (const [what, role] of [['edit', ''], ['review', 'Systems'], ['review', 'Safety'], ['release', ''], ['read', '']]) for (const x of ['ann', 'bob', 'rita', 'rolf', 'max', 'eve']) await right(x, what, role, false);
    for (const [who, role] of [['anna', 'Safety'], ['rita', 'Systems']]) expect(await right(who, 'review', role)).toMatchObject({ ok: true });
    expect([await faults(), await approve('anna', 'Safety')]).toEqual([[], OWN]);
    expect(await approve('rita', 'Systems')).toMatchObject({ ok: true });
  }), 60_000);

  // Numbers are given out anew, which only the engine of the tests lets somebody do.
  if (inside) {
    /** People, whose accounts change. `account` is null for somebody who has none any more. */
    interface Person { account: string | null; wrote: boolean; pending: boolean }
    const moves = (t: Begun) => ({
      /** The accounts get these numbers, as a server gives them. */
      renumber: async (to: [string, number][]) => {
        for (const [k, base] of [[0, 900000], [1, 0]] as const) for (const [i, [who, n]] of to.entries()) {
          const [was, now] = [await t.number(who), k ? n : base + i];
          await t.sql('update pg_auth_members set member = $2::oid where member = $1::oid', [was, now]);
          await t.sql('update pg_authid set oid = $2::oid where oid = $1::oid', [was, now]);
        }
      },
      strangers: async () => (await t.sql('select login, id::int from icd_governed.strangers($1, true) order by 2, 1', [t.id])) as { login: string; id: number }[],
    });

    it('has one of seven people count who committed, on a fresh server that gives the same numbers to others', () => run(async (t) => {
      const { s, id, own, faults, approve, right, say, give } = t;
      const m = moves(t);
      expect(await s.commit(id, 'bob', 'c1')).toMatchObject({ ok: true });
      const numbers = await Promise.all(EVERYBODY.map((x) => t.number(x)));
      const n = numbers[EVERYBODY.indexOf('bob')];
      await m.renumber(EVERYBODY.map((x, i) => [x, numbers[(i + 1) % numbers.length]]));
      await give(same);
      expect(await m.strangers()).toEqual([{ login: s.as('bob'), id: n }]);
      await say('bob', n, 'bob');
      expect([await m.strangers(), await faults()]).toEqual([[], []]);
      expect(await Promise.all(EVERYBODY.map(own))).toEqual(EVERYBODY.map((x) => x === 'bob'));
      for (const x of EVERYBODY) expect(await right(x, 'review', 'Safety')).toMatchObject({ ok: true });
      expect(await approve('bob', 'Safety')).toEqual(OWN);
      for (const x of EVERYBODY.filter((y) => y !== 'bob')) {
        expect([x, await approve(x, 'Safety')]).toEqual([x, expect.objectContaining({ ok: true })]);
        const given = (await s.events(id, 'approve')).at(-1)!.number;
        expect(await t.act(x, 'revoke_approval', id, given, 'next')).toMatchObject({ ok: true });
      }
    }), 60_000);

    it('keeps the author of an edit when somebody with that number edits after a move', () => run(async (t) => {
      const { s, id, give, own, say } = t;
      const m = moves(t);
      const edit = (x: 'ann' | 'bob') => s.attempt(x, 'update icd_workbench.signals set position = position + 1 where project_id = $1', [id]);
      expect(await edit('ann')).toBeGreaterThan(0);
      const [ann, bob] = [await t.number('ann'), await t.number('bob')];
      await m.renumber([['ann', bob], ['bob', ann]]);
      await give(same);
      expect(await edit('bob')).toBeGreaterThan(0);
      expect(await s.commit(id, 'bob', 'c1')).toMatchObject({ ok: true });
      expect(await m.strangers()).toEqual([{ login: s.as('ann'), id: ann }]);
      await say('ann', ann, 'ann');
      expect([await own('ann'), await own('bob'), await own('rita')]).toEqual([true, true, false]);
    }), 60_000);

    it('asks again when somebody leaves a name and number that they came back to', () => run(async (t) => {
      const { s, id, own, say } = t;
      const m = moves(t);
      expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
      const n = await t.number('ann');
      const to = async (was: string, name: string, number: number) => { if (was !== name) await t.sql(`alter role ${s.as(was)} rename to ${s.as(name)}`); await m.renumber([[name, number]]); };
      await to('ann', 'anna', 700001);
      await say('ann', n, 'anna');
      await to('anna', 'ann', n);
      expect(await m.strangers()).toEqual([{ login: s.as('anna'), id: 700001 }]);
      await say('anna', 700001, 'ann');
      expect([await m.strangers(), await own('ann')]).toEqual([[], true]);
      await to('ann', 'zoe', 700002);
      expect(await m.strangers()).toEqual([{ login: s.as('ann'), id: n }]);
      await say('ann', n, 'zoe');
      expect([await m.strangers(), await own('zoe')]).toEqual([[], true]);
    }), 60_000);

    // Where two people had one name and number for what is not released, both can count.
    it.each([1, 2, 3, 4, 5, 6])('has exactly those count who wrote it, after any moves and new names with true answers (%i)', (seed) => run(async (t) => {
      const { s, id, sql, own, faults, approve, give } = t;
      const m = moves(t);
      let x = seed * 7919;
      const some = (n: number) => { x = (x * 48271) % 2147483647; return x % n; };
      const pick = <T,>(of: T[]) => of[some(of.length)];
      const people: Person[] = EVERYBODY.map((account) => ({ account, wrote: false, pending: false }));
      /** The manager can have another name too. */
      const right = (who: string, what: string, role = '') => t.act(people[0].account!, 'set_right', id, s.as(who), what, role, true, 'test');
      const there = () => people.filter((p) => p.account !== null);
      const pool = await Promise.all(EVERYBODY.map((a) => t.number(a)));
      /** Whose each name with a number is, in what is not released yet: of two people, whoever wrote or was named last. */
      const whose = new Map<string, Person>();
      /** The same for good, as it can still be asked about an account that an answer named. */
      const ever = new Map<string, Person>();
      /** All of them. */
      const under = new Map<string, Set<Person>>();
      /** Who had a name and number under which somebody else wrote something that is not released. Those can count as well: in doubt there is one author more. */
      const doubt = new Set<Person>();
      /** Whether somebody can come to it: not while the one who wrote has it still, as then nobody could answer for them. */
      const held = new Map<Person, string>();
      const free = (p: Person, name: string, n: number) => { const by = whose.get(`${name} ${n}`) ?? p; return by === p || by.account === null || held.get(by) !== `${name} ${n}`; };
      let actor: Person | undefined;
      let left: Person | undefined;
      const note = async (p: Person) => {
        const k = `${p.account} ${await t.number(p.account!)}`;
        whose.set(k, p);
        ever.set(k, p);
        under.set(k, (under.get(k) ?? new Set()).add(p));
      };
      /** New names, each to be free, in one step: also swapped. */
      const rename = async (to: Map<Person, string>) => {
        const were = Object.fromEntries([...to].map(([p, name]) => [p.account!, name]));
        for (const [i, a] of Object.keys(were).entries()) await sql(`alter role ${s.as(a)} rename to ${s.as(`between${i}`)}`);
        for (const [i, a] of Object.values(were).entries()) await sql(`alter role ${s.as(`between${i}`)} rename to ${s.as(a)}`);
        for (const [p, name] of to) p.account = name;
        return were;
      };
      /** True answers, until nothing is asked. */
      const answer = async () => {
        for (let round = 0; ; round++) {
          expect(round).toBeLessThan(4);
          const open = await m.strangers();
          if (!open.length) return;
          for (const { login, id: n } of open) {
            const name = EVERYBODY.concat('anna', 'robert', 'zoe').find((a) => s.as(a) === login)!;
            const who = (whose.get(`${name} ${n}`) ?? ever.get(`${name} ${n}`))!;
            const others: string[] = [];
            if (who.account === null) for (const p of there()) if (p.account === name || (await t.number(p.account!)) === n) others.push(p.account!);
            await t.say(name, n, who.account, who.account === null ? others : undefined);
            if (who.account !== null) await note(who);
          }
        }
      };
      let next = '';
      for (let step = 0; step < 16; step++) {
        // After a release two people get the name and the number of each other, and one of them commits.
        const what = next || pick(['commit', 'commit', 'edit', 'move', 'move', 'rename', 'swap', 'gone', 'release', 'release', 'again', 'again', 'again']);
        held.clear();
        for (const p of there()) held.set(p, `${p.account} ${await t.number(p.account!)}`);
        next = what === 'edit' && some(2) ? 'leave' : what === 'leave' ? 'again' : what === 'again' ? pick(['edit', 'commit']) : what === 'release' ? 'exchange' : what === 'exchange' ? 'commit' : '';
        if (what === 'commit' || what === 'edit') {
          const p = actor?.account ? actor : pick(there());
          actor = undefined;
          expect(await right(p.account!, 'edit')).toMatchObject({ ok: true });
          await note(p);
          if (what === 'edit') { await sql(`set session authorization ${s.as(p.account!)}`); await sql('update icd_workbench.signals set position = position + 1 where project_id = $1', [id]); await sql(`set session authorization ${s.server.at('').user}`); p.pending = true; left = p; }
          else {
            const was = (await sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [id]))[0].value as { signals: { id: string; description?: string }[] };
            const c = `c${step}`;
            const design = { ...was, signals: was.signals.map((y, i) => (i ? y : { ...y, description: c })) };
            const record = { id: c, rev: c, format: FORM, message: c, design: checksum(design as never), changes: [{ path: ['signals', was.signals[0].id, 'description'], before: was.signals[0].description, after: c }] };
            expect(await t.act(p.account!, 'commit', id, (await s.state(id)).commit_no, JSON.stringify(record), JSON.stringify(design))).toMatchObject({ ok: true });
            // All whose edits are in no commit yet are authors of it too.
            for (const y of people) if (y.pending) y.wrote = true;
            p.wrote = true;
          }
        } else if (what === 'release') {
          const n = (await s.state(id)).commit_no;
          await sql('select icd_governed.take($1)', [id]);
          await sql(`select icd_governed.record($1, 'release', json_build_object('commit', $2::integer, 'label', $3::text))`, [id, n, `r${step}`]);
          // The newest commit counts in any case, so what is known starts with one more.
          const p = there()[0];
          expect(await right(p.account!, 'edit')).toMatchObject({ ok: true });
          for (const y of people) y.wrote = y.pending;
          // From here on somebody else can have the name and the number of whoever wrote before.
          for (const [k, all] of under) {
            for (const y of all) if (!y.pending) all.delete(y);
            if (!all.size) { under.delete(k); whose.delete(k); } else if (!all.has(whose.get(k)!)) whose.set(k, [...all].at(-1)!);
          }
          if (!whose.size) doubt.clear();
          await note(p);
          const was = (await sql(`select value from icd_workbench.project_parts where project_id = $1 and name = 'committed'`, [id]))[0].value as { signals: { id: string; description?: string }[] };
          const design = { ...was, signals: was.signals.map((y, i) => (i ? y : { ...y, description: `after ${step}` })) };
          const record = { id: `a${step}`, rev: `a${step}`, format: FORM, message: 'x', design: checksum(design as never), changes: [{ path: ['signals', was.signals[0].id, 'description'], before: was.signals[0].description, after: `after ${step}` }] };
          expect(await t.act(p.account!, 'commit', id, n, JSON.stringify(record), JSON.stringify(design))).toMatchObject({ ok: true });
          p.wrote = true;
        } else if (what === 'gone') {
          const p = pick(there().slice(1));
          if (!p || there().length < 5) continue;
          await sql(`delete from icd_governed.rights where login = $1`, [s.as(p.account!)]);
          await sql(`drop owned by ${s.as(p.account!)}; drop role ${s.as(p.account!)}`);
          p.account = null;
        } else {
          const all = there();
          const unused = EVERYBODY.concat('anna', 'robert', 'zoe').filter((a) => !all.some((p) => p.account === a));
          const [a, b] = [pick(all), pick(all)];
          const names = new Map(all.map((p) => [p, p.account!]));
          if (what === 'swap' || what === 'exchange') { names.set(a, b.account!); names.set(b, a.account!); } else if (what === 'leave') { if (!left?.account) continue; names.set(left, pick(unused)); } else if (what === 'rename' || what === 'move' && some(2)) names.set(a, pick(unused));
          let numbers = new Map<Person, number>();
          for (const p of all) numbers.set(p, await t.number(p.account!));
          // Whoever edited gets another name and another number, so that those are free.
          if (what === 'leave') numbers.set(left!, 700000 + step);
          if (what === 'again') {
            // Somebody comes to a name and a number under which another one wrote.
            const old = [...whose].map(([k, y]) => ({ name: k.split(' ')[0], n: Number(k.split(' ')[1]), y })).filter((o) => o.y !== a && unused.includes(o.name) && !all.some((p) => p !== a && numbers.get(p) === o.n) && !(o.y.account !== null && held.get(o.y) === `${o.name} ${o.n}`));
            if (!old.length) { next = ''; continue; }
            const o = pick(old);
            names.set(a, o.name);
            numbers.set(a, o.n);
            actor = a;
          }
          if (what === 'exchange') { const n = numbers.get(a)!; numbers.set(a, numbers.get(b)!); numbers.set(b, n); }
          if (what === 'move') {
            const by = 1 + some(pool.length - 1);
            const off = some(pool.length);
            numbers = new Map(all.map((p, i) => [p, pool[(i * (pool.length % 2 ? by : 1) + off) % pool.length]]));
            if (new Set(numbers.values()).size < all.length) continue;
          }
          if (all.some((p) => !free(p, names.get(p)!, numbers.get(p)!))) continue;
          for (const p of all) if ([...under.get(`${names.get(p)} ${numbers.get(p)}`) ?? []].some((y) => y !== p)) doubt.add(p);
          const were = await rename(names);
          await m.renumber(all.map((p) => [p.account!, numbers.get(p)!]));
          const withRights = (await sql('select distinct login::text as x from icd_governed.rights')).map((r) => r.x);
          await give(Object.fromEntries(Object.entries(were).filter(([k]) => withRights.includes(s.as(k)))));
        }
        const waits = (await m.strangers()).length > 0;
        if (!waits) expect(await faults()).toEqual([]);
        await answer();
        expect(await faults()).toEqual([]);
        for (const p of there()) if (p.wrote || !doubt.has(p)) expect([seed, step, what, p.account, await own(p.account!)]).toEqual([seed, step, what, p.account, p.wrote]);
        const p = pick(there());
        expect(await right(p.account!, 'review', 'Safety')).toMatchObject({ ok: true });
        if ((await s.state(id)).commit_no > 1) {
          const said = (await approve(p.account!, 'Safety')) as { ok: boolean; why?: string };
          if (p.wrote) expect(said).toEqual(OWN); else if (!said.ok && !doubt.has(p)) expect(said.why).toBe('This approval was given already.');
        }
      }
    }), 60_000);
  }
});

describe.each(ENGINES.flatMap(([engine, inside]) => BEFORE_3.map((from) => ({ engine, inside, from }))))('an update from form $from with a project whose number did not come from the server, on $engine', ({ inside, from }) => {
  const withNumber = async (number: string) => {
    const s = await setting({ embedded: inside, change: inForm(from) });
    const next = `alter table icd_workbench.projects alter column id restart with`;
    await s.project();
    await s.server.sql(`${next} ${number}`);
    const { id, name } = await s.governed(releasable());
    await s.server.sql(`${next} 2`);
    await s.usualRights(id);
    const made = async (x: string) => Number((await s.rows('ann', `insert into icd_workbench.projects (name, format) values ($1, 5) returning id`, [x]))[0].id);
    const update = async (check = false) => { const c = await s.server.connect(); try { await c.query(s.own(protectionUpdateScript(check))); } catch (e) { await c.query('rollback'); throw e; } finally { c.close(); } };
    const form = async () => (await s.server.sql('select format from icd_governed.meta'))[0].format;
    return { s, id, name, made, update, form };
  };

  it('goes on after that number, so that people make projects as before', async () => {
    const { s, id, made, update, form } = await withNumber('5000');
    try {
      expect(await made('before')).toBe(2);
      await s.server.sql(`insert into icd_workbench.projects (id, name, format) overriding system value values (5002, 'near', 5)`);
      await update(true);
      // Only tried, so the number goes back too.
      expect([await form(), await made('tried')]).toEqual([from, 3]);
      await update();
      expect([id, await form(), await made('after')]).toEqual([5000, PROTECTION_FORMAT, 5003]);
      const plain = await s.project();
      await s.server.sql(`select icd_governed.govern($1, $2, array['Systems'], false, 'r')`, [plain.id, s.as('manager')]);
    } finally { await s.stop(); }
  }, 60_000);

  it('stops, and says what to do, where that leaves no numbers', async () => {
    const { s, name, made, update, form } = await withNumber('9007199254740000');
    try {
      await expect(update()).rejects.toThrow(`The governed project "${name}" has the number 9007199254740000, which did not come from the server and leaves too few for new projects. Copy the project into another database`);
      expect([await form(), await made('after')]).toEqual([from, 2]);
      expect(await s.server.sql('select 1 from icd_governed.projects')).toHaveLength(1);
    } finally { await s.stop(); }
  }, 60_000);
});

describe.each(ENGINES.flatMap(([engine, inside]) => EARLIER.map((from) => ({ engine, inside, from }))))('an update from form $from that finds an account above the rules, on $engine', ({ inside, from }) => {
  it('goes through, names it, and leaves the approvals', async () => {
    const s = await setting({ embedded: inside, change: inForm(from) });
    const [rita, one] = [s.as('rita'), s.as('one')];
    const early = from < 3;
    try {
      const { id, name } = await s.governed(releasable());
      await s.usualRights(id);
      expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
      for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(id, who, role)).toMatchObject({ ok: true });
      await s.server.sql(`create role ${one} createrole; grant ${one} to ${rita}`);
      // From form 3 on such a right stops the update, as the protection is not as it was set up.
      if (early) await s.server.sql(`grant insert on icd_governed.rights to ${s.as('eve')}`);
      const kept = async () => [await s.server.sql('select * from icd_governed.rights order by login, what, role'), await s.server.sql(`select number, sum, data::text from icd_governed.events where action <> 'protected' order by project_id, number`)];
      const counting = async () => (await s.rows('eve', 'select number, role from icd_governed.counting($1) order by 1', [id]));
      const [before, stood] = [await kept(), await counting()];
      expect(stood).toHaveLength(2);
      const [{ first }] = await s.server.sql('select rolname as first from pg_roles where oid = 10');
      const says = `${rita} has a right here and is above the rules: it can take on the role ${one} (${rita} in ${one}, granted by ${first}), which can make and change accounts.`;
      const admin = await s.server.connect();
      try {
        for (const check of [true, false]) {
          const results = (await admin.query(s.own(protectionUpdateScript(check)))) as unknown as { rows: Record<string, unknown>[] }[];
          const waits = results.flatMap((r) => r.rows).filter((r) => 'approvals_and_releases_wait_for' in r);
          expect(waits).toHaveLength(early ? 2 : 1);
          // In any order: servers sort words in different ways. The commit here holds what is not in the working copy, and the older form has nobody noted for the difference.
          for (const x of [...(early ? [`select icd_governed.settle(${id}, `] : []), says]) expect(waits).toContainEqual({ project: name, approvals_and_releases_wait_for: expect.stringContaining(x) });
          expect((await s.server.sql('select format from icd_governed.meta'))[0].format).toBe(check ? from : PROTECTION_FORMAT);
        }
      } finally { admin.close(); }
      expect([await kept(), await counting()]).toEqual([before, stood]);
      expect((await s.server.sql(`select has_table_privilege($1, 'icd_governed.rights', 'INSERT') as x`, [s.as('eve')]))[0].x).toBe(false);
      expect(await s.release(id, 'max', '1')).toMatchObject({ ok: false, why: expect.stringContaining(says) });
      await s.server.sql(`revoke ${one} from ${rita}`);
      if (early) {
        expect(await s.release(id, 'max', '1')).toMatchObject({ ok: false, why: expect.stringContaining('edits that nobody is noted for') });
        expect(await s.commit(id, 'bob', 'c2')).toMatchObject({ ok: false, why: expect.stringContaining('edits that nobody is noted for') });
        await s.settle(id, ['ann']);
      }
      expect(await counting()).toEqual(stood);
      expect(await s.release(id, 'max', '1')).toMatchObject({ ok: true });
    } finally {
      await s.server.sql(`drop role if exists ${one}`);
      await s.stop();
    }
  }, 60_000);
});
