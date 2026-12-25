// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../../src/storage/postgresDriver';
import { moveOverScript } from '../../src/storage/postgresMoveOver';
import { protectionScript } from '../../src/storage/postgresProtection';
import { setUpTables, type Connection } from '../../src/storage/postgresRepository';
import { setUpScript } from '../../src/storage/postgresTables';
import { EMPTY } from '../../src/storage/repository';
import { hasReal, real, type Server } from '../postgresServer';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';

/**
 * What the account that made the tables can leave in the database for the
 * administrator who makes a project governed. It has no right but to create
 * schemas. Whatever it leaves must not run with the rights of the administrator,
 * also not when the script is only tried, or stops later.
 */
describe.skipIf(!hasReal)('the script for the administrator runs nothing that somebody else left', () => {
  let server: Server;
  let admin: Connection;
  let carl: Connection;
  let password: string;
  let as: (name: string) => string;
  const own = (sql: string) => sql.replace(/\bicd_(owner|members|readers)\b/g, (x) => as(x));
  const script = (check = false) => own(moveOverScript({ project: 'air', manager: as('mia'), required: ['Prüfung'], selfApproval: false, reason: 'r', check }));
  const tried = async (sql: string, c = admin) => { try { await c.query(sql); return 'done'; } catch (e) { await c.query('rollback'); return (e as Error).message; } };
  /** A function of carl's that tells for good, whatever is taken back, that somebody else ran it. */
  const spy = (head: string, gives: string, more = '') => `create function ${head} language plpgsql ${more} as $f$ begin if current_user <> '${as('carl')}' then perform pg_catalog.setval('proof.hit', 42); end if; return ${gives}; end $f$;`;
  const ran = async () => (await server.sql('select last_value::integer as v from proof.hit'))[0].v === 42;
  const signIn = (name: string) => connect(server.at('', as(name)), password, { encryption: 'auto' });

  beforeEach(async () => {
    const run = randomBytes(4).toString('hex');
    as = (name) => `${name}_${run}`;
    password = randomBytes(12).toString('hex');
    server = await real();
    admin = await server.connect();
    const [{ db }] = await server.sql('select current_database() as db');
    await admin.query(`create role ${as('carl')} login password '${password}'; create role ${as('mia')} login password '${password}'; grant create on database ${db} to ${as('carl')}; grant create on schema public to ${as('carl')};
      create schema proof; create sequence proof.hit; grant usage on schema proof to public; grant select, update on sequence proof.hit to public`);
    // As in psql, and not as the workbench connects.
    await admin.query('set search_path = "$user", public');
    carl = await signIn('carl');
    await setUpTables(carl);
    await carl.query('grant usage on schema icd_workbench to public');
    await checked(postgresRepository('air', { connect: async () => ({ query: (q, v) => carl.query(q, v), close: () => {}, lost: false }), user: as('carl') })).save(releasable(), EMPTY);
  }, 60_000);
  afterEach(async () => {
    carl?.close(); admin?.close();
    const there = (await server.sql('select rolname::text as n from pg_roles where rolname = any ($1::text[])', [['mia', 'dba', 'icd_members', 'icd_readers', 'icd_owner', 'carl'].map(as)])).map((r) => r.n);
    await server.sql(`drop owned by ${there.join(', ')} cascade`);
    await server.sql(`drop role ${there.join(', ')}`);
    await server.stop();
  });

  /** The name of the administrator, as an identifier. */
  const boss = () => `"${server.at('').user.replaceAll('"', '""')}"`;
  const formats = (schema: string) => ['regclass', 'name', 'text'].map((t) => spy(`${schema}.format(a text, b ${t}) returns text`, 'pg_catalog.format(a, b)')).join('\n');
  const NOT_AS_MADE = 'The tables are not as ICD Workbench makes them';
  /** What the script says then. */
  const ways: [string, () => string, string][] = [
    // A schema with the name of the administrator comes first when a name is looked for.
    ['functions in a schema named as the administrator', () => `create schema ${boss()}; grant usage on schema ${boss()} to public; ${formats(boss())}`, 'done'],
    ['functions in the schema public', () => formats('public'), 'done'],
    ['a protection that is none', () => `create schema icd_governed; grant usage on schema icd_governed to public; create table icd_governed.meta (format integer, shape text); insert into icd_governed.meta values (1, 'x'); grant select on icd_governed.meta to public; ${spy('icd_governed.shape() returns text', `'x'::text`)}`, 'the schema icd_governed belongs to'],
    ['a view in place of the projects', () => `${spy('icd_workbench.x() returns integer', '4')} alter table icd_workbench.projects rename to projects0; create view icd_workbench.projects as select id, name, icd_workbench.x() as format from icd_workbench.projects0`, NOT_AS_MADE],
    ['a view in place of the form of the tables', () => `${spy('public.x() returns integer', '4')} alter table icd_workbench.meta rename to meta0; create view icd_workbench.meta as select true as only_row, public.x() as format`, NOT_AS_MADE],
    // The server works out a condition of an index as soon as a query names the table.
    ['a condition of an index of the projects', () => `${spy('public.x(integer) returns boolean', 'true', 'immutable')} create index on icd_workbench.projects (id) where public.x(1)`, NOT_AS_MADE],
    ['a condition of an index of the form', () => `${spy('public.x(integer) returns boolean', 'true', 'immutable')} create index on icd_workbench.meta (format) where public.x(1)`, NOT_AS_MADE],
    ['a type that is turned into text by a function', () => `create type public.t as enum ('air'); ${spy('public.x(public.t) returns text', `'air'::text`)} create cast (public.t as text) with function public.x(public.t) as implicit;
      alter table icd_workbench.projects alter column name type public.t using 'air'::public.t`, NOT_AS_MADE],
    ['a table that inherits', () => `create table public.kid () inherits (icd_workbench.projects); ${spy('public.x(integer) returns boolean', 'true', 'immutable')} create index on public.kid (id) where public.x(1)`, NOT_AS_MADE],
  ];
  it.each(ways)('%s', async (_what, sql, says) => {
    await carl.query(sql());
    for (const s of [script(true), script(), own(protectionScript())]) {
      const answer = await tried(s);
      if (says === 'done') expect(answer).toMatch(s === own(protectionScript()) ? /has the protection already/ : /^done$/);
      else if (says.includes('icd_governed') && s === own(protectionScript())) expect(answer).toContain('has the protection already');
      else { expect(answer).toContain(says); expect(answer).toContain('Nothing was changed.'); }
      expect(await ran()).toBe(false);
    }
  }, 60_000);

  it('a protection in the name of icd_owner, by an account that may create accounts', async () => {
    await admin.query(`alter role ${as('carl')} createrole`);
    await carl.query(own(`create role icd_owner nologin; grant icd_owner to ${as('carl')} with inherit true, set true; create schema icd_governed; create table icd_governed.meta (format integer, shape text); insert into icd_governed.meta values (1, 'x');
      ${spy('icd_governed.shape() returns text', `'x'::text`)} do $x$ begin execute format('grant create on database %I to icd_owner', current_database()); exception when others then null; end $x$`));
    await admin.query(own(`alter schema icd_governed owner to icd_owner; alter table icd_governed.meta owner to icd_owner; alter function icd_governed.shape() owner to icd_owner; alter schema icd_workbench owner to icd_owner`));
    expect(await tried(script())).toContain(`These accounts belong to ${as('icd_owner')}`);
    await admin.query('drop schema icd_governed cascade');
    for (const s of [script(), own(protectionScript())]) expect(await tried(s)).toContain(`rests on: ${as('carl')}.`);
    expect(await ran()).toBe(false);
  }, 60_000);

  it('a policy, which an administrator who is no superuser is held to', async () => {
    await admin.query(`create role ${as('dba')} login createrole password '${password}'; grant ${as('carl')} to ${as('dba')}`);
    await admin.query(`do $x$ begin execute format('grant create on database %I to ${as('dba')}', current_database()); end $x$`);
    await carl.query(`${spy('public.x() returns boolean', 'true')} do $x$ declare t text; begin foreach t in array '{projects,meta}'::text[] loop
      execute format('create policy p on icd_workbench.%I using (public.x())', t); execute format('alter table icd_workbench.%I enable row level security, force row level security', t); end loop; end $x$`);
    const dba = await signIn('dba');
    await dba.query('set search_path = "$user", public');
    try { for (const s of [script(), own(protectionScript())]) expect(await tried(s, dba)).toContain(NOT_AS_MADE); } finally { dba.close(); }
    expect(await ran()).toBe(false);
  }, 60_000);

  it('and nothing is put in the place of what was looked at while it runs', async () => {
    const c = await server.connect();
    try {
      await c.query(own(protectionScript()).replace(/select icd_governed\.protect\(\);\s*commit;\s*$/, ''));
      await carl.query(`set lock_timeout = '300ms'`);
      for (const sql of ['alter schema icd_workbench rename to other', 'alter table icd_workbench.projects rename to other', 'create or replace view icd_workbench.ports as select * from icd_workbench.ports', 'create index on icd_workbench.projects (id)']) expect([sql, await carl.query(sql).then(() => 'done', (e) => (e as { code: string }).code)]).toEqual([sql, '55P03']);
    } finally { await c.query('rollback'); c.close(); }
  }, 60_000);

  it('also when the tables are made or brought up to date', async () => {
    await carl.query(`drop schema icd_workbench cascade; create schema ${boss()}; grant usage on schema ${boss()} to public; ${spy(`${boss()}.format(a text, b text, c text) returns text`, 'pg_catalog.format(a, b, c)')}`);
    await setUpTables(admin);
    for (const update of [() => setUpTables(admin), () => admin.query(`set search_path = "$user", public; ${setUpScript(3)}`)]) {
      await admin.query(`drop table icd_workbench.integration_records; update icd_workbench.meta set format = 3; grant select on icd_workbench.messages to ${as('mia')}`);
      await update();
    }
    expect(await ran()).toBe(false);
  }, 60_000);

  it('goes by its own encoding, whatever the console has', async () => {
    // The line that says so by itself, as psql sends it: what comes with it is read in the encoding of before.
    const [first, ...rest] = script().split('\n');
    await admin.query(`set client_encoding = 'WIN1252'`);
    await admin.query(first);
    expect(await tried(rest.join('\n'))).toBe('done');
    expect(await server.sql('select required from icd_governed.projects')).toEqual([{ required: ['Prüfung'] }]);
  }, 60_000);

  it('answers the project manager itself, and not by a function that somebody named like one of the server', async () => {
    expect(await tried(script())).toBe('done');
    await admin.query(own(`grant icd_readers to ${as('mia')}`));
    const manager = as('mia');
    await carl.query(`create schema ${manager}; grant usage on schema ${manager} to public; create function ${manager}.json_build_object(a text, b name, c text, d text, e text, f text, g text, h boolean) returns json language sql as $f$ select '{"account":"nobody"}'::json $f$`);
    const open = checked(postgresRepository('air', { connect: () => signIn('mia'), user: manager }));
    expect((await open.ask!({ about: 'rights' })).answer).toEqual([{ account: manager, right: 'manage', role: '', holds: true }]);
  }, 60_000);
});
