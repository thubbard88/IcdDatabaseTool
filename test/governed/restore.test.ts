// @vitest-environment node
import { afterAll, beforeAll, expect, describe, it } from 'vitest';
import { copyProject } from '../../src/storage/copyProject';
import { connect } from '../../src/storage/postgresDriver';
import type { Connection } from '../../src/storage/postgresRepository';
import type { Server } from '../postgresServer';
import { commandsOn, hasTools, toolsFor, type Tools } from '../postgresTools';
import { checked, postgresRepository } from '../present';
import { releasable } from '../releaseFixture';
import { asText, catalogueOf } from './catalogue';
import { checking } from './checking';
import { CHECKERS, codeOf, PEOPLE, setting, type Setting, type Who } from './setting';

/** Backup and restore of a database with governed projects, with the commands and statements of docs/operations.md. */

const [, backUp, backUpAccounts, , restoreBeside, restoreWhole, restoreAccounts] = commandsOn('operations.md', 'sh');
const [WRITE_DOWN, WHO, WAITS, SHOW, GIVE, SAY, LOOK, ...more] = commandsOn('operations.md', 'sql');

it('every statement on the page is run here', () => {
  expect(more).toEqual([]);
});

describe.skipIf(!hasTools)('a governed project', () => {
  let s: Setting;
  let tools: Tools;
  let name: string;
  let p: number;
  let other: number;
  let project: string;
  /** Not in the database that is removed. */
  let root: Connection;
  let was: string[];
  let written: Record<string, unknown>[];
  const ok = async (work: Promise<{ ok: boolean; why?: string }>) => expect(await work).toMatchObject({ ok: true });
  const run = (block: string) => block.split('\n').forEach((x) => tools.run(x));
  const rows = async (c: Connection, sql: string, values?: unknown[]) => (await c.query(sql, values)).rows;
  /** Every row, all that the catalogs say, and where the numbers go on. */
  const all = async (c: Connection) => {
    const tables = (await rows(c, `select c.oid::regclass::text as t, c.relkind as k from pg_class c where c.relkind in ('r', 'S') and c.relnamespace::regnamespace::text in ('icd_workbench', 'icd_governed') order by 1`)) as { t: string; k: string }[];
    const held: string[] = [];
    for (const { t, k } of tables) held.push(`${t}: ${JSON.stringify(await rows(c, k === 'S' ? `select last_value::text, is_called from ${t}` : `select x::text from ${t} x order by 1`))}`);
    return [asText(await catalogueOf({ sql: (text: string) => rows(c, text) } as unknown as Server, s.as)), ...held];
  };
  /** The people in another database, each with their own connection. */
  const enter = async (database: string, people: readonly Who[] = PEOPLE) => {
    const at = {} as Record<Who, Connection>;
    const admin = await s.into(database);
    for (const x of people) at[x] = await s.into(database, x);
    const call = async (who: Who, f: string, ...values: unknown[]) => (await rows(at[who], `select icd_governed.${f}(${values.map((_, i) => `$${i + 1}`)}) as a`, values))[0].a as { ok: boolean; why?: string; event?: number };
    const now = async () => (await rows(admin, 'select * from icd_governed.projects where project_id = $1', [p]))[0] as { commit_no: number; checksum: string; policy_no: number; decisions_no: number };
    return {
      at, admin, call,
      approve: async (who: Who, role: string) => { const n = await now(); return call(who, 'approve', p, n.commit_no, n.checksum, n.policy_no, n.decisions_no, role); },
      release: async (who: Who, label: string) => { const n = await now(); return call(who, 'release', p, n.commit_no, n.checksum, n.policy_no, label, '{"errors":0,"warnings":0}', 'test'); },
      list: async (who: Who, f: string, ...values: unknown[]) => (await rows(at[who], `select icd_governed.${f}(${values.map((_, i) => `$${i + 1}`)}) as x`, values)).map((r) => r.x),
      end: () => { admin.close(); for (const x of Object.values(at)) x.close(); },
    };
  };
  type Inside = Awaited<ReturnType<typeof enter>>;
  /** What goes through of what nobody may do, whatever right they have. */
  const attacks = async (r: Inside) => {
    const through: string[] = [];
    for (const [who, c] of Object.entries(r.at)) {
      for (const sql of [
        ...['history', 'baselines', 'approval_records', 'dispositions'].flatMap((t) => [`update icd_workbench.${t} set data = '{}' where project_id = ${p}`, `delete from icd_workbench.${t} where project_id = ${p}`, `insert into icd_workbench.${t} (project_id, record, position, data) values (${p}, 'forged', -99, '{}')`]),
        ...['events', 'rights', 'projects', 'contributors', 'refused'].flatMap((t) => [`delete from icd_governed.${t}`, `update icd_governed.${t} set project_id = project_id`]),
        `update icd_workbench.project_parts set value = '[]' where project_id = ${p} and name = 'committed'`, `delete from icd_workbench.projects where id = ${p}`,
        `insert into icd_governed.rights select ${p}, session_user, oid, 'manage', '' from pg_roles where rolname = session_user`,
      ]) {
        const n = await c.query(`with x as (${sql} returning 1) select count(*)::int as n from x`).then((x) => x.rows[0].n, (e) => { if (!e.code) throw e; return 0; });
        if (n) through.push(`${who}: ${sql}`);
      }
      for (const sql of ['truncate icd_governed.events cascade', `select icd_governed.record(${p}, 'approve', '{}')`, 'select icd_governed.protect()', `set role ${s.as('icd_owner')}`, 'alter table icd_governed.events disable trigger keep', `update icd_governed.meta set shape = ''`]) {
        if ((await codeOf(c.query(sql))) === 'done') through.push(`${who}: ${sql}`);
      }
    }
    return through;
  };
  /** The statements of the page, for the accounts of this test. */
  /** Gives what it showed before it gave it. */
  const confirm = async (c: Connection, people: Partial<Record<Who, string>>) => {
    const shown = (await c.query(SHOW.replace('{"mia": "mia"}', JSON.stringify(Object.fromEntries(Object.entries(people).map(([k, v]) => [s.as(k), s.as(v)])))))) as unknown as { rows: Record<string, unknown>[] }[];
    try { await c.query(GIVE); } catch (e) { await c.query('rollback'); throw e; }
    return shown.at(-1)!.rows;
  };
  const say = (c: Connection, name: string, number: number, is: string | null, others?: string[]) => rows(c, SAY.replace('[{"name": "ann", "number": 16390, "is": "anna"}]', JSON.stringify([{ name: s.as(name), number, is: is && s.as(is), ...(others && { others: others.map(s.as) }) }])));
  const waiting = async (c: Connection) => (await rows(c, WAITS)).filter((x) => x.project === project).map((x) => x.waits_for);
  const repo = (database: string, who: Who, path = project) => checked(postgresRepository(path, { user: s.as(who), connect: () => s.into(database, who) }));

  beforeAll(async () => {
    s = await setting();
    name = s.server.at('').database;
    root = await connect({ ...s.server.at(''), database: 'postgres' }, s.server.password, { encryption: 'auto' });
    tools = toolsFor(s.server, name);
    ({ id: p, name: project } = await s.governed(releasable()));
    other = (await s.governed(releasable())).id;
    await s.usualRights(p);
    await ok(s.commit(p, 'ann', 'c1'));
    await ok(s.approve(p, 'rita', 'Systems'));
    await ok(s.approve(p, 'rolf', 'Safety'));
    await ok(s.release(p, 'max', '2.4'));
    expect((await s.release(p, 'eve', '9.9')).ok).toBe(false);
    await ok(s.commit(p, 'ann', 'c2'));
    await ok(s.approve(p, 'rita', 'Systems'));
    await s.at.bob.query('update icd_workbench.signals set data = data where project_id = $1', [p]);
    written = await s.server.sql(WRITE_DOWN);
    was = await all(await s.into(name));
    run(backUp);
    run(backUpAccounts);
  }, 120_000);
  afterAll(async () => {
    await root?.query(`drop database if exists ${name}_restored with (force)`);
    // The accounts go after the database, as its own connection does not last through these tests.
    await s?.server.stop();
    const names = [...PEOPLE, ...CHECKERS, 'icd_members', 'icd_readers', 'icd_owner'].map((x) => s.as(x));
    const there = root ? (await rows(root, 'select rolname::text as n from pg_roles where rolname = any ($1::text[])', [names])).map((r) => r.n) : [];
    if (there.length) await root.query(`drop role ${there.join(', ')}`);
    root?.close();
    tools?.stop();
  }, 60_000);

  it('is not backed up by an account that works in it, also not a part of it that looks whole', () => {
    for (const who of ['manager', 'ann', 'eve'] as Who[]) {
      const as = { user: s.as(who), password: s.password };
      for (const how of ['', '--enable-row-security ', '--enable-row-security --schema=icd_workbench ']) expect(tools.refused(backUp.replace('icd.dump icd', `part.list ${how}icd`), as)).toMatch(/pg_dump: error: .*(permission denied|user may lack SELECT privilege)/);
      expect(tools.refused(backUpAccounts.replace('accounts.sql', 'part.list'), as)).toContain('permission denied');
    }
  }, 60_000);

  it('is the same when it is restored beside, and what was lost since the backup is noticed', async () => {
    run(restoreBeside);
    const r = await enter(`${name}_restored`);
    try {
      expect(await all(r.admin)).toEqual(was);
      expect(await attacks(r)).toEqual([]);
      const again = await rows(r.admin, WRITE_DOWN);
      expect(written).toHaveLength(4);
      expect(written.find((x) => x.name === 'the protection')!.sum).toBe('as it was set up');
      // The sum over the protection too: nobody has to set it up again.
      expect(again).toEqual(written);
      expect([await rows(r.admin, WHO), await rows(r.admin, WAITS)]).toEqual([[], []]);
      expect([await r.list('eve', 'problems', p), await r.list('eve', 'verify', p)]).toEqual([[], []]);
      expect(await repo(`${name}_restored`, 'eve').load()).toEqual(await repo(name, 'eve').load());
      // Somebody with a right in it alone sees it.
      expect([(await rows(r.at.eve, 'select id::int from icd_workbench.projects')).map((x) => x.id), (await rows(r.at.manager, 'select id::int from icd_workbench.projects order by 1')).map((x) => x.id)]).toEqual([[p], [p, other]]);

      // After the backup.
      await ok(s.right(p, 'rolf', 'review', 'Safety', false));
      const [last] = await s.server.sql('select events::int as n, last_sum as sum from icd_governed.projects where project_id = $1', [p]);
      expect([await r.list('eve', 'verify', p, last.n, last.sum), await s.rows('eve', 'select icd_governed.verify($1, $2, $3)', [p, last.n, last.sum])]).toEqual([[`Event ${last.n} is not the one that was exported.`], []]);

      await expect(say(r.admin, 'ann', 1, 'ann')).rejects.toThrow('No project has this author');
      const event = written.find((x) => x.name === project)!;
      const look = LOOK.replaceAll('Demo', project).replace('14,', `${event.number},`).replace('the sum of event 14', String(event.sum)).split('\n');
      expect(look).toHaveLength(2);
      for (const x of look) expect(await rows(r.at.eve, x)).toEqual([]);
      // The right that was taken away is back, and so is the approval of before.
      await ok(r.approve('rolf', 'Safety'));
      await ok(r.release('max', '2.5'));
      expect(await r.list('eve', 'verify', p)).toEqual([]);

      // It is not put back as a governed one.
      await copyProject(repo(`${name}_restored`, 'ann'), repo(name, 'ann', 'copied'));
      expect((await repo(name, 'ann', 'copied').load())!.governed).toBeUndefined();
    } finally { r.end(); }
  }, 120_000);

  it('is open to nobody until the restore is done', async () => {
    const database = `${name}_restored`;
    await root.query(`drop database if exists ${database} with (force)`);
    const [make, fill] = restoreBeside.split('\n');
    tools.run(make);
    const r = await enter(database);
    const step = (which: string) => { tools.run(`pg_restore --list icd.dump | grep ${which} > part.list`); tools.run(fill.replace('--exit-on-error', '--exit-on-error --use-list=part.list')); };
    try {
      // The rights come last, as pg_restore does it by itself. Until then nothing can be read, also when it is stopped there.
      for (const which of [`-E '^[0-9]+; .* (SCHEMA|TYPE|FUNCTION|TABLE|VIEW|SEQUENCE|SEQUENCE OWNED BY|DEFAULT|TABLE DATA|SEQUENCE SET) ' | grep -v ' ACL '`, `-vE '^[0-9]+; .* (SCHEMA|TYPE|FUNCTION|TABLE|VIEW|SEQUENCE|SEQUENCE OWNED BY|DEFAULT|TABLE DATA|SEQUENCE SET) '  | grep -v ' ACL '`]) {
        step(which);
        expect(await attacks(r)).toEqual([]);
        for (const who of PEOPLE) for (const t of ['icd_workbench.projects', 'icd_workbench.history', 'icd_governed.events']) expect(await codeOf(r.at[who].query(`select from ${t}`))).toBe('42501');
      }
      step(`' ACL '`);
      expect(await attacks(r)).toEqual([]);
      expect(await all(r.admin)).toEqual(was);
    } finally { r.end(); }
  }, 120_000);

  it('gives nobody a right where the accounts have other numbers, until they are confirmed', async () => {
    // As on another server: the database and the accounts are gone, and the accounts are made again.
    for (const x of Object.values(s.at)) x.close();
    await root.query(`drop database if exists ${name}_restored with (force)`);
    await root.query(`drop database ${name} with (force)`);
    const names = [...PEOPLE, ...CHECKERS, 'icd_members', 'icd_readers', 'icd_owner'].map((x) => s.as(x));
    await root.query(`drop role ${names.join(', ')}`);
    expect(tools.refused(restoreWhole)).toMatch(/role "icd_owner_\w+" does not exist/);
    // The server is in use by other tests, so only the lines of these accounts, as the page says.
    const [file] = /accounts\.sql/.exec(restoreAccounts)!;
    tools.run(`grep -E '${names.join('|')}' ${file} > part.list`);
    tools.run(restoreAccounts.replace(file, 'part.list').replace('psql -X', 'psql -X -v ON_ERROR_STOP=1'));
    run(restoreWhole);

    const r = await enter(name);
    try {
      expect(await all(r.admin)).toEqual(was);
      expect(await attacks(r)).toEqual([]);
      for (const who of PEOPLE) expect([who, await rows(r.at[who], 'select from icd_workbench.projects'), await r.list(who, 'may', p, 'read')]).toEqual([who, [], [false]]);
      expect(await r.call('manager', 'set_right', p, s.as('ann'), 'edit', '', true, 'x')).toMatchObject({ ok: false });
      expect((await rows(r.admin, WHO)).filter((x) => x.project === project).map((x) => [x.account, x.is_there])).toEqual(['ann', 'bob', 'eve', 'manager', 'max', 'rita', 'rolf'].map((x) => [s.as(x), true]));

      const events = async () => (await rows(r.admin, 'select project_id::int as p, events::int as n from icd_governed.projects order by 1')).map((x) => [Number(x.p), Number(x.n)]);
      const were = await events();
      for (const people of [{ manager: 'nobody' }, { max: 'max', nobody: 'max' }]) await expect(confirm(r.admin, people)).rejects.toThrow('There is no such right or account');
      expect(await events()).toEqual(were);
      expect(await confirm(r.admin, { ann: 'ann', rita: 'rita' })).toMatchObject([{ project, here: s.as('ann'), may: 'edit' }, { project, here: s.as('rita'), may: 'review', approval: 'Systems' }]);
      // Only where something changed, and once.
      expect(await events()).toEqual(were.map(([x, n]) => [x, x === p ? n + 2 : n]));
      expect(await confirm(r.admin, { ann: 'ann' })).toEqual([]);
      expect(await events()).toEqual(were.map(([x, n]) => [x, x === p ? n + 2 : n]));
      expect((await confirm(r.admin, { manager: 'manager' })).map((x) => x.project).sort()).toEqual([project, (await rows(r.admin, 'select name from icd_workbench.projects where id = $1', [other]))[0].name].sort());
      // Ann committed what is not released yet, and Bob edited since.
      const authors = (await rows(r.admin, 'select login, id::int from icd_governed.strangers($1, true) order by 1', [p])) as { login: string; id: number }[];
      expect(authors.map((x) => x.login)).toEqual([s.as('ann'), s.as('bob')]);
      expect(await waiting(r.admin)).toContainEqual(expect.stringContaining(`It is not known who ${s.as('ann')} with the number ${authors[0].id} is here`));
      await expect(say(r.admin, 'ann', authors[0].id, null)).rejects.toThrow(`${s.as('ann')} for ${s.as('ann')} with the number`);
      expect(await say(r.admin, 'ann', authors[0].id, 'ann')).toEqual([{ project, authors_before: null, authors_after: s.as('ann') }]);
      expect(await say(r.admin, 'bob', authors[1].id, 'bob')).toEqual([{ project, authors_before: s.as('ann'), authors_after: `${s.as('ann')}, ${s.as('bob')}` }]);
      expect((await r.list('manager', 'problems', p)).sort()).toEqual(['bob', 'eve', 'max', 'rolf'].map((x) => `The account ${s.as(x)} is not the one the right was given to.`));
      expect([await r.list('manager', 'verify', p), await r.list('manager', 'counting', p), await r.list('eve', 'may', p, 'read')]).toEqual([[], [], [false]]);
      for (const [who, what, role] of [['bob', 'edit', ''], ['rolf', 'review', 'Safety'], ['max', 'release', ''], ['eve', 'read', '']]) await ok(r.call('manager', 'set_right', p, s.as(who), what, role, true, 'The same person as before.'));
      expect([await r.list('eve', 'problems', p), await rows(r.admin, WHO)]).toEqual([[], []]);
      // The approval of before does not count any more. An author is still known.
      expect(await r.release('max', '2.5')).toMatchObject({ ok: false, why: 'These approvals are missing: Systems, Safety.' });
      await ok(r.call('manager', 'set_right', p, s.as('ann'), 'review', 'Systems', true, 'test'));
      expect(await r.approve('ann', 'Systems')).toMatchObject({ ok: false, why: 'Nobody approves their own work in this project.' });
      await ok(r.approve('rita', 'Systems'));
      await ok(r.approve('rolf', 'Safety'));
      await ok(r.release('max', '2.5'));
      expect(await r.list('eve', 'verify', p)).toEqual([]);
      expect(await attacks(r)).toEqual([]);
    } finally { r.end(); }
  }, 120_000);
});

describe.skipIf(!hasTools)('a project with a release policy and a second check', () => {
  it('has both after a restore, and the check still counts for the same accounts', async () => {
    const s = await setting();
    const { database } = s.server.at('');
    const tools = toolsFor(s.server, database);
    try {
      const c = checking(s);
      await c.name('checker');
      const { id: p } = await c.ready();
      const { event } = await c.check(p);
      expect(event).toBeGreaterThan(0);
      for (const block of [backUp, restoreBeside]) block.split('\n').forEach((x) => tools.run(x));
      const what = `select (select shape = icd_governed.shape() from icd_governed.meta) as whole, release_policy::text as policy, policy_sum, (select json_agg(e.* order by e.number)::text from icd_governed.evidence e) as reports,
        (select json_agg(k.* order by k.login)::text from icd_governed.checkers k) as checkers from icd_governed.projects`;
      const [admin, eve] = [await s.into(`${database}_restored`), await s.into(`${database}_restored`, 'eve')];
      try {
        const was = await s.server.sql(what);
        expect(was).toEqual([expect.objectContaining({ whole: true })]);
        expect((await admin.query(what)).rows).toEqual(was);
        expect((await eve.query('select icd_governed.fitting_evidence($1)::int as n', [p])).rows).toEqual([{ n: event }]);
        for (const f of ['problems', 'verify']) expect([f, (await eve.query(`select icd_governed.${f}($1)`, [p])).rows]).toEqual([f, []]);
      } finally { admin.close(); eve.close(); }
    } finally {
      await s.server.sql(`drop database if exists ${database}_restored with (force)`);
      tools.stop();
      await s.stop();
    }
  }, 120_000);
});
