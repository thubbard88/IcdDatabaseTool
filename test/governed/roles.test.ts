// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moveOverScript, protectionUpdateScript } from '../../src/storage/postgresMoveOver';
import { protectionForms, PROTECTION_FORMAT } from '../../src/storage/postgresProtection';
import { hasReal } from '../postgresServer';
import { postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { EMPTY } from '../../src/storage/repository';
import { codeOf, setting, type Setting } from './setting';

/**
 * What form 3 of the protection looks at beside the account itself (#391): roles that it may take on, by however many steps, rights to
 * settings, rights to the tables of the protection, and what the server itself keeps. In a new installation, and after an update from each
 * form before. On the embedded engine too, and on a real server where there is one.
 */

const inForm = (n: number) => (sql: string) => sql.replace(protectionForms(), () => protectionForms(n));
const ENGINES: [string, boolean][] = [['the embedded engine', true], ...(hasReal ? [['a real server', false] as [string, boolean]] : [])];
const EARLIER = Array.from({ length: PROTECTION_FORMAT - 1 }, (_, i) => i + 1);
const TO_DO = 'An administrator of the database takes that';

/** `give` and `take` go to the server as an administrator. `role` is a role of its own that is there while it is tried. */
interface Way { what: string; give: string; take: string; says: string; from?: number; inside?: true }

describe.each(ENGINES.flatMap(([engine, inside]) => [PROTECTION_FORMAT, ...EARLIER].map((n) => ({ engine, inside, n, how: n === PROTECTION_FORMAT ? 'a new installation' : `an update from form ${n}` }))))('after $how, on $engine', ({ inside, n }) => {
  let s: Setting;
  let p: number;
  let version: number;
  const as = (who: string) => s.as(who);
  const problems = async (project = p) => (await s.rows('eve', 'select icd_governed.problems($1) as x', [project])).map((r) => r.x as string);
  const faults = async (project = p) => (await s.server.sql('select icd_governed.faults($1) as x', [project])).map((r) => r.x as string);
  const counting = async () => (await s.rows('eve', 'select role from icd_governed.counting($1) order by 1', [p])).map((r) => r.role);

  beforeAll(async () => {
    s = await setting({ embedded: inside, change: inForm(n) });
    p = (await s.governed()).id;
    await s.usualRights(p);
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
      await stops({ what: attribute, give: roles(attribute), take: drop, says: `it can take on the role ${one}, which ${says}` });
    }
    for (const how of ['with inherit false, set true', 'with inherit true, set false', 'with inherit false, set false, admin true']) {
      await stops({ what: how, give: roles('superuser', how), take: drop, says: `it can take on the role ${one}, which is a superuser` });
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
      ['pg_create_subscription', 'what another server sends'], ['pg_maintain', 'lock and rebuild', 170000], ['pg_write_all_data', 'which can write to every table'], ['pg_read_all_data', 'also where the server keeps passwords']];
    for (const [role, says, from = 0] of ways) {
      if (version < from) continue;
      await stops({ what: role, give: `create role ${one}; grant ${role} to ${one}; grant ${one} to ${ann}`, take: `drop role ${one}`, says: `it can take on the role ${role}, which ` });
      await stops({ what: role, give: `grant ${role} to ${ann}`, take: `revoke ${role} from ${ann}`, says });
    }
    const [{ db, owner }] = await s.server.sql('select current_database() as db, pg_get_userbyid(datdba) as owner from pg_database where datname = current_database()');
    await stops({ what: 'owner of the database', give: `create role ${one}; grant ${one} to ${ann}; alter database ${db} owner to ${one}`, take: `alter database ${db} owner to "${owner}"; drop role ${one}`, says: `it can take on the role ${one}, which owns this database` });
  }, 60_000);

  it('finds rights to settings, and settings that somebody works with', async () => {
    const [ann, one] = [as('ann'), as('one')];
    const all: Way[] = [
      { what: 'a setting', give: `grant set on parameter session_replication_role to ${ann}`, take: `revoke set on parameter session_replication_role from ${ann}`, says: 'it may set session_replication_role.' },
      { what: 'by a role', give: `create role ${one}; grant ${one} to ${ann} with inherit false; grant set on parameter session_replication_role to ${one}`, take: `revoke set on parameter session_replication_role from ${one}; drop role ${one}`, says: `it can take on the role ${one}, which may set session_replication_role` },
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
    await stops({ what: 'passwords by a role', give: `create role ${one}; grant ${one} to ${ann}; grant select on pg_catalog.pg_shadow to ${one}`, take: `drop owned by ${one}; drop role ${one}`, says: `it can take on the role ${one}, which may read pg_shadow` });
    await stops({ what: 'a table by a role', give: `create role ${one}; grant ${one} to ${ann}; grant insert on icd_governed.rights to ${one}`, take: `drop owned by ${one}; drop role ${one}`, says: `it can take on the role ${one}, which may write to icd_governed.rights` });
    await stops({ what: 'files', give: `grant execute on function pg_catalog.lo_export(oid, text) to ${ann}`, take: `revoke execute on function pg_catalog.lo_export(oid, text) from ${ann}`, says: 'it may call lo_export' });
    for (const [give, take, says] of [
      [`grant create on schema pg_catalog to ${ann}`, `revoke create on schema pg_catalog from ${ann}`, 'can add to the schema pg_catalog'],
      [`create function pg_catalog.icd_test_only() returns integer language sql as 'select 1'; alter function pg_catalog.icd_test_only() owner to ${ann}`, 'drop function pg_catalog.icd_test_only()', `belongs to ${ann}, who is no superuser`],
      [`alter role ${owner} bypassrls`, `alter role ${owner} nobypassrls`, 'has rights that it must not have'],
      ['alter table icd_governed.events enable replica trigger keep', 'alter table icd_governed.events enable trigger keep', 'is switched off in ordinary sessions'],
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
    try { await expect(s.server.sql(`select icd_governed.govern($1, $2, array['Systems'], false, 'r')`, [id, ann])).rejects.toThrow(`is above the rules: it can take on the role ${one}, which is a superuser.`); } finally { await s.server.sql(`drop role ${one}`); }
  });

  it('releases on the approvals that stood all the while', async () => {
    expect(await counting()).toEqual(['Safety', 'Systems']);
    expect(await s.release(p, 'max', '1')).toMatchObject({ ok: true });
    expect((await s.rows('eve', 'select icd_governed.verify($1) as x', [p])).map((r) => r.x)).toEqual([]);
  });
});

describe.each(ENGINES.flatMap(([engine, inside]) => EARLIER.map((from) => ({ engine, inside, from }))))('an update from form $from that finds an account above the rules, on $engine', ({ inside, from }) => {
  it('goes through, names it, and leaves the approvals', async () => {
    const s = await setting({ embedded: inside, change: inForm(from) });
    const [rita, one] = [s.as('rita'), s.as('one')];
    try {
      const { id, name } = await s.governed();
      await s.usualRights(id);
      expect(await s.commit(id, 'ann', 'c1')).toMatchObject({ ok: true });
      for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) expect(await s.approve(id, who, role)).toMatchObject({ ok: true });
      await s.server.sql(`create role ${one} createrole; grant ${one} to ${rita}; grant insert on icd_governed.rights to ${s.as('eve')}`);
      const kept = async () => [await s.server.sql('select * from icd_governed.rights order by login, what, role'), await s.server.sql(`select number, sum, data::text from icd_governed.events where action <> 'protected' order by project_id, number`)];
      const counting = async () => (await s.rows('eve', 'select number, role from icd_governed.counting($1) order by 1', [id]));
      const [before, stood] = [await kept(), await counting()];
      expect(stood).toHaveLength(2);
      const says = `${rita} has a right here and is above the rules: it can take on the role ${one}, which can make and change accounts.`;
      const admin = await s.server.connect();
      try {
        for (const check of [true, false]) {
          const results = (await admin.query(s.own(protectionUpdateScript(check)))) as unknown as { rows: Record<string, unknown>[] }[];
          expect(results.flatMap((r) => r.rows).filter((r) => 'approvals_and_releases_wait_for' in r)).toEqual([{ project: name, approvals_and_releases_wait_for: expect.stringContaining(says) }]);
          expect((await s.server.sql('select format from icd_governed.meta'))[0].format).toBe(check ? from : PROTECTION_FORMAT);
        }
      } finally { admin.close(); }
      expect([await kept(), await counting()]).toEqual([before, stood]);
      expect((await s.server.sql(`select has_table_privilege($1, 'icd_governed.rights', 'INSERT') as x`, [s.as('eve')]))[0].x).toBe(false);
      expect(await s.release(id, 'max', '1')).toMatchObject({ ok: false, why: expect.stringContaining(says) });
      await s.server.sql(`revoke ${one} from ${rita}`);
      expect(await s.release(id, 'max', '1')).toMatchObject({ ok: true });
    } finally {
      await s.server.sql(`drop role if exists ${one}`);
      await s.stop();
    }
  }, 60_000);
});
