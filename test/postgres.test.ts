// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { copyProject } from '../src/storage/copyProject';
import { readFolder, writeFolder } from './folder';
import type { DatabaseLocation } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { connect } from '../src/storage/postgresDriver';
import { NotSetUpError, projectNames, RefusedError, setUpTables, tablesReady, type Connection } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { ConflictError, EMPTY, UnreachableError } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { hasReal, real, servers, type Server } from './postgresServer';
import { named, stored } from '../src/core/stored/names';
import { keptDesign, received, withDesign } from '../src/core/stored/records';
import { redundantExample } from '../src/webview/model/sampleRedundant';
import { checked, jsonRepository, postgresRepository, toFiles } from './present';

const old = stored(sampleProject());
const labelled = (baselineLabel: string): Project => ({ ...old, baselineLabel });
const failure = (work: Promise<unknown>): Promise<any> => work.then(() => expect.fail('It was not refused.'), (e) => e);
const withTables = async (server: Server) => { const c = await server.connect(); await setUpTables(c); c.close(); return server; };
const tidy: (() => unknown)[] = [];
afterEach(async () => { for (const f of tidy.splice(0).reverse()) await f(); });
const folder = () => { const f = mkdtempSync(join(tmpdir(), 'icd-copy-')); tidy.push(() => rmSync(f, { recursive: true, force: true })); return f; };

describe.each(servers)('on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => { server = await withTables(await start()); }, 60_000);
  afterAll(() => server?.stop());
  let n = 0;
  const fresh = () => `p${++n}`;
  const repo = (name: string, connecting: () => Promise<Connection> = () => server.connect()) => postgresRepository(name, { connect: connecting, user: 'me', pollMs: 10 });

  it('keeps parts and fields that nobody has told it about', async () => {
    const name = fresh();
    const next = { ...old, people: [{ name: 'A' }], approvalsNeeded: { release: true }, signals: old.signals.map((s, i) => (i ? s : { ...s, someday: { deep: [1, null] } })) } as unknown as Project;
    await repo(name).save(next, EMPTY);
    const back = (await repo(name).load())!;
    expect(back.project).toEqual(next);
    expect(back.unknown).toEqual({ people: [{ name: 'A' }], approvalsNeeded: { release: true } });
  });

  it('takes names and keys as they are, whatever characters are in them', async () => {
    const name = `x'); drop table ${SCHEMA}.signals; -- "ü"`;
    const odd = { ...old, signals: old.signals.map((s, i) => (i ? s : { ...s, id: `a'"\\{},$1`, name: 'NULL' })) };
    const rev = await repo(name).save(odd, EMPTY);
    await repo(name).save({ ...odd, signals: odd.signals.slice(1) }, rev);
    expect((await repo(name).load())!.project.signals).toEqual(old.signals.slice(1));
  });

  it('writes only the rows that differ', async () => {
    const name = fresh();
    const rev = await repo(name).save(old, EMPTY);
    const written = async () => Object.fromEntries((await server.sql(`select s.record, s.xmin::text as x from ${SCHEMA}.signals s join ${SCHEMA}.projects p on p.id = s.project_id where p.name = $1`, [name])).map((r) => [r.record, r.x]));
    const before = await written();
    await repo(name).save({ ...old, signals: old.signals.map((s, i) => (i === 2 ? { ...s, description: 'new' } : s)) }, rev);
    const after = await written();
    expect(Object.keys(after).filter((k) => after[k] !== before[k])).toEqual([old.signals[2].id]);
  });

  it('notices a change made with SQL, and does not write over it', async () => {
    const name = fresh();
    const r = repo(name);
    const rev = await r.save(old, EMPTY);
    const onChange = vi.fn();
    const watching = r.watch(onChange, () => {});
    tidy.push(() => watching.dispose());
    await server.sql(`update ${SCHEMA}.signals set data = (data::jsonb || '{"rateHz": 7}')::json where record = $1 and project_id = (select id from ${SCHEMA}.projects where name = $2)`, [old.signals[0].id, name]);
    const e = await failure(repo(name).save(labelled('mine'), rev));
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.stored.project.signals[0].rateHz).toBe(7);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].project.signals[0].rateHz).toBe(7);
  });

  it('can be asked with SQL', async () => {
    const name = fresh();
    await repo(name).save(old, EMPTY);
    const ask = (what: string, from: string) => server.sql(`select ${what} from ${SCHEMA}.${from} x join ${SCHEMA}.projects p on p.id = x.project_id where p.name = $1`, [name]);
    expect(await ask('x.id, x.rate_hz', 'signals')).toEqual(expect.arrayContaining(old.signals.map((s) => ({ id: s.id, rate_hz: s.rateHz ?? null }))));
    expect((await ask('x.message_id', 'message_signals')).length).toBe(old.messages.flatMap((m) => m.signalIds).length);
    expect((await ask('x.device', 'routing')).length).toBe(Object.values(old.roles).flatMap((r) => Object.keys(r)).length);
    expect((await ask('x.device', 'ports')).length).toBe(old.devices.flatMap((d) => d.ports).length);
    expect((await ask('x.id', 'frames')).length).toBe(old.realizations.flatMap((r) => r.frames).length);
    expect((await ask('x.name', 'frame_fields')).length).toBe(old.realizations.flatMap((r) => r.frames.flatMap((f) => f.layout?.fields ?? [])).length);
  });

  it('refuses text that a database cannot hold, naming the record, and writes nothing', async () => {
    const name = fresh();
    const rev = await repo(name).save(old, EMPTY);
    const e = await failure(repo(name).save({ ...labelled('x'), signals: old.signals.map((s, i) => (i ? s : { ...s, description: 'a\0b' })) }, rev));
    expect(e.message).toMatch(new RegExp(`^Nothing was written. signals ${old.signals[0].id} holds a character`));
    expect((await repo(name).load())!.revision).toBe(rev);
  });

  it('goes on after the connection was lost while idle, and says once that it cannot see changes', async () => {
    const name = fresh();
    let away = false;
    const open: Connection[] = [];
    const r = repo(name, async () => { if (away) throw new UnreachableError('gone'); const c = await server.connect(); open.push(c); return c; });
    const rev = await r.save(old, EMPTY);
    const [onChange, onError] = [vi.fn(), vi.fn()];
    const watching = r.watch(onChange, onError);
    tidy.push(() => watching.dispose());
    await vi.waitFor(() => expect(open.length).toBe(2));
    away = true;
    open[1].close();
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    await new Promise((d) => setTimeout(d, 100));
    expect(onError.mock.calls.filter(([e]) => e.message === 'gone')).toHaveLength(1);
    expect(onError.mock.calls.every(([e]) => e instanceof UnreachableError)).toBe(true);
    away = false;
    const theirs = await repo(name).save(labelled('theirs'), rev);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].revision).toBe(theirs);
    await r.save(labelled('mine'), theirs);
  });

  it('does not wait for an answer to a rollback on a connection that is gone', async () => {
    const asked: string[] = [];
    let closed = 0;
    const r = repo(fresh(), async () => ({ lost: false, close: () => { closed += 1; }, query: async (sql) => { asked.push(sql); if (asked.length > 1) throw new UnreachableError('timeout'); return { rows: [] }; } }));
    await expect(r.load()).rejects.toThrow('timeout');
    expect(asked).toHaveLength(2);
    expect(closed).toBeGreaterThan(0);
  });

  it('does not keep knocking once it was turned away', async () => {
    const connecting = vi.fn(async (): Promise<Connection> => { throw new RefusedError('wrong password'); });
    const r = repo(fresh(), connecting);
    await expect(r.load()).rejects.toThrow('wrong password');
    const onError = vi.fn();
    const watching = r.watch(() => {}, onError);
    tidy.push(() => watching.dispose());
    await new Promise((d) => setTimeout(d, 100));
    expect(connecting).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('says when it can be reached again', async () => {
    const name = fresh();
    await repo(name).save(old, EMPTY);
    let away = false;
    const r = repo(name, async () => { if (away) throw new UnreachableError('away'); return server.connect(); });
    await r.load();
    const seen: string[] = [];
    away = true;
    const watching = r.watch(() => seen.push('change'), (e) => seen.push(e.message), (read) => { if (seen.at(-1) !== 'fine') seen.push(read ? 'read' : 'fine'); });
    tidy.push(() => watching.dispose());
    await vi.waitFor(() => expect(seen).toEqual(['away']));
    away = false;
    await vi.waitFor(() => expect(seen).toEqual(['away', 'fine']));
  });

  it('says when the project is removed, and lets it be stored again', async () => {
    const name = fresh();
    const r = repo(name);
    await r.save({ ...old, unknownThing: 1 } as Project, EMPTY);
    const onError = vi.fn();
    const watching = r.watch(() => {}, onError);
    tidy.push(() => watching.dispose());
    await server.sql(`delete from ${SCHEMA}.projects where name = $1`, [name]);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0][0].message).toMatch(/gone from the database, or this account may no longer see it\./);
    await r.save(old, EMPTY);
    expect((await r.load())!.unknown).toEqual({ unknownThing: 1 });
  });

  it('does not say it is stored when the confirmation was lost, and finds out on the next save', async () => {
    const name = fresh();
    let cut = true;
    const r = repo(name, async () => {
      const c = await server.connect();
      return { close: c.close, get lost() { return c.lost; }, query: async (sql, values) => { const answer = await c.query(sql, values); if (cut && sql === 'commit') { cut = false; throw new UnreachableError('cut'); } return answer; } };
    });
    await expect(r.save(old, EMPTY)).rejects.toThrow(/not known whether it was stored. Save again/);
    expect(await r.save(old, EMPTY)).toBe((await r.load())!.revision);
  });

  it('is not given a reference that leads nowhere unless somebody wants it', async () => {
    const name = fresh();
    await repo(name).save(stored(redundantExample()), EMPTY);
    const posts: ToWebview[] = [];
    let asked = 0;
    const host = new SessionHost((at) => checked(repo((at as DatabaseLocation).project)), { post: (m) => posts.push(m), ask: async () => { asked += 1; return undefined; }, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
    tidy.push(() => host.closed());
    await host.start(server.at(name));
    const { session, revision, project } = posts.find((m) => m.type === 'project')!;
    const p = named(received(project!));
    const lost = withDesign(p, { ...keptDesign(p), devices: keptDesign(p).devices.map((d) => (d.name === 'ADC-C' ? { ...d, interfaceRevision: 'ICD-IFC-0001-R2' } : d)) });
    await host.receive({ type: 'save', session, version: 1, base: revision, project: lost });
    expect(posts.at(-1)).toMatchObject({ type: 'saveFailed', message: expect.stringMatching(/lead nowhere/) });
    expect(asked).toBe(1);
    expect((await repo(name).load())!.revision).toBe(revision);
  });

  it('shows two people who save what the other did, and loses neither', async () => {
    const name = fresh();
    await repo(name).save(old, EMPTY);
    const someone = () => {
      const posts: ToWebview[] = [];
      const host = new SessionHost((at) => checked(repo((at as DatabaseLocation).project)), { post: (m) => posts.push(m), ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { known: 'me', need: async () => 'me' });
      tidy.push(() => host.closed());
      return { host, last: <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()! };
    };
    const [a, b] = [someone(), someone()];
    await a.host.start(server.at(name));
    await b.host.start(server.at(name));
    const opened = b.last('project');
    expect(opened.folder).toContain(`${name} in database`);
    const save = (who: typeof a, project: Project) => { const { session, revision } = who.last('project'); return who.host.receive({ type: 'save', session, version: 1, base: revision, project }); };
    await save(a, labelled('A'));
    await b.host.receive({ type: 'save', session: opened.session, version: 1, base: opened.revision, project: labelled('B') });
    expect(b.last('saved')).toBeUndefined();
    expect(b.last('conflict').project!.baselineLabel).toBe('A');
    await b.host.receive({ type: 'save', session: opened.session, version: 2, base: b.last('conflict').revision, project: labelled('A and B') });
    expect(b.last('saved')).toBeDefined();
    await vi.waitFor(() => expect(a.last('project').project!.baselineLabel).toBe('A and B'));
  });

  it('takes a project started without a place, and never over one that got there first', async () => {
    const [name, taken] = [fresh(), fresh()];
    const posts: ToWebview[] = [];
    const errors: string[] = [];
    let before = async () => {};
    const host = new SessionHost((at) => checked(repo((at as DatabaseLocation).project)), {
      post: (m) => posts.push(m), ask: async () => { await before(); return 'Save project here'; }, error: (m) => errors.push(m), show: () => {}, reopen: () => {},
    }, { known: 'me', need: async () => 'me' });
    tidy.push(() => host.closed());
    await host.start(undefined);
    await host.receive({ type: 'draft', session: 1, version: 1, base: EMPTY, project: labelled('new') });
    before = async () => { await repo(taken).save(labelled('theirs'), EMPTY); };
    expect(await host.switchTo(server.at(taken))).toBe(false);
    expect(errors[0]).toMatch(/Another program put a project there/);
    expect(host.unsaved).toBe(true);
    expect((await repo(taken).load())!.project.baselineLabel).toBe('theirs');
    before = async () => {};
    expect(await host.switchTo(server.at(name))).toBe(true);
    expect(posts.at(-1)).toMatchObject({ type: 'savedAs', session: 1, version: 1 });
    expect(host.unsaved).toBe(false);
    expect((await repo(name).load())!.project).toMatchObject({ ...labelled('new'), lastChanged: expect.anything() });
  });

  it('copies a folder to the database and back, down to the last character', async () => {
    const [first, second] = [folder(), folder()];
    const files = toFiles(old);
    files['project.json'] = JSON.stringify({ ...JSON.parse(files['project.json']), later: { a: 1 } }, null, 2) + '\n';
    writeFolder(first, files);
    const [from, database, to] = [checked(jsonRepository(first)), checked(repo(fresh())), checked(jsonRepository(second))];
    expect((await copyProject(from, database)).unknown).toEqual(['later']);
    expect((await copyProject(database, to)).unknown).toEqual(['later']);
    expect(readFolder(second)).toEqual(files);
  });

  it('keeps bus types, who changed what and the rule on approvals, each in its place', async () => {
    const name = fresh();
    const busTypes = [{ name: 'TTP', base: 'time-triggered', settings: [{ name: 'Slot', unit: 'us', value: '100' }], address: { kind: 'none' as const }, color: '#123', fill: '#456' }];
    const marks = { 'signals/ICD-SIG-0611': { by: 'Ann', at: '2026-01-02T03:04:05.000Z', content: 'abc' }, missingApprovals: { by: 'Bob', at: '2026-01-03T03:04:05.000Z' } };
    const next: Project = { ...old, busTypes, lastChanged: marks, missingApprovals: 'block', committed: { ...old.committed, busTypes } };
    const rev = await checked(repo(name)).save(next, EMPTY);
    expect((await checked(repo(name)).load())!.project).toEqual(next);
    const ask = (what: string, from: string) => server.sql(`select ${what} from ${SCHEMA}.${from} x where project_id = (select id from ${SCHEMA}.projects where name = $1) order by 1`, [name]);
    expect(await ask('name, base', 'bus_types')).toEqual([{ name: 'TTP', base: 'time-triggered' }]);
    expect(await ask('record, changed_by', 'last_changed')).toEqual(expect.arrayContaining([{ record: 'signals/ICD-SIG-0611', changed_by: 'Ann' }, { record: 'missingApprovals', changed_by: 'Bob' }]));
    const { busTypes: _t, lastChanged: _l, missingApprovals: _m, ...without } = next;
    await checked(repo(name)).save(without, rev);
    expect((await checked(repo(name)).load())!.project).toEqual(without);
  });

  it('copies through the session: with the names of the original, and not at all without a name', async () => {
    const [first, second, name] = [folder(), folder(), fresh()];
    const marks = { 'signals/ICD-SIG-0611': { by: 'Ann', at: '2026-01-02T03:04:05.000Z' } };
    // A release from before the rule, and a commit without an author, belong to the original and do not stand in the way.
    const from: Project = { ...old, missingApprovals: 'block', lastChanged: marks, history: [{ rev: 'r900', id: 'x', message: 'no author' }, ...old.history], baselines: [{ label: 'Old', id: 'old', state: 'Released' }, ...old.baselines] };
    await checked(jsonRepository(first)).save(from, EMPTY);
    let me: string | undefined;
    const host = new SessionHost((at) => checked(at.kind === 'folder' ? jsonRepository(at.path) : repo(at.project)), { post: () => {}, ask: async () => undefined, error: () => {}, show: () => {}, reopen: () => {} }, { get known() { return me; }, need: async () => me });
    await expect(host.copy({ kind: 'folder', path: first }, server.at(name))).rejects.toThrow(/no name was given/);
    expect(await repo(name).load()).toBeUndefined();
    me = 'Copier';
    await host.copy({ kind: 'folder', path: first }, server.at(name));
    expect((await checked(repo(name)).load())!.project).toEqual(from);
    await host.copy(server.at(name), { kind: 'folder', path: second });
    expect(readFolder(second)).toEqual(readFolder(first));
    await expect(host.copy(server.at(name), { kind: 'folder', path: second })).rejects.toThrow(/There is a project already/);
  });

  it('copies nothing over a project, from nothing, or that does not arrive whole', async () => {
    const [empty, full, other] = [checked(repo(fresh())), checked(repo(fresh())), checked(repo(fresh()))];
    const rev = await full.save(old, EMPTY);
    await other.save(labelled('other'), EMPTY);
    await expect(copyProject(empty, full)).rejects.toThrow(/Nothing is stored yet/);
    await expect(copyProject(other, full)).rejects.toThrow(/There is a project already/);
    expect((await full.load())!.revision).toBe(rev);
    // Someone stores a project there after the first look.
    let looked = false;
    await expect(copyProject(other, { load: async () => { if (looked) return full.load(); looked = true; return undefined; }, save: (...p) => full.save(...p) })).rejects.toThrow(/There is a project already/);
    await expect(copyProject(full, { load: async () => (looked = !looked) ? { project: labelled('bent'), revision: 'r' } : undefined, save: async () => 'r' })).rejects.toThrow(/does not read back the same/);
  });
});

describe.each(servers)('the tables, on %s', (_name, start) => {
  let server: Server;
  let c: Connection;
  beforeAll(async () => { server = await start(); c = await server.connect(); }, 60_000);
  afterAll(async () => { c?.close(); await server?.stop(); });
  const repo = () => postgresRepository('p', { connect: () => server.connect(), user: 'me' });

  it('are asked for when they are not there, made once, and left alone when they are newer', async () => {
    expect(await tablesReady(c)).toBe(false);
    for (const work of [() => repo().load(), () => repo().save(old, EMPTY)]) expect(await failure(work())).toBeInstanceOf(NotSetUpError);
    expect(await server.sql('select 1 from information_schema.schemata where schema_name = $1', [SCHEMA])).toEqual([]);

    const d = await server.connect();
    await Promise.all([setUpTables(c), setUpTables(d)]);
    d.close();
    expect(await tablesReady(c)).toBe(true);
    const rev = await repo().save(old, EMPTY);
    await setUpTables(c);
    expect(await projectNames(c)).toEqual(['p']);

    await c.query(`update ${SCHEMA}.meta set format = 99`);
    for (const work of [() => repo().load(), () => repo().save(labelled('x'), rev), () => setUpTables(c), () => tablesReady(c)]) expect((await failure(work())).message).toMatch(/tables are in format 99, made by a newer version/);
    await c.query(`update ${SCHEMA}.meta set format = 3`);
    expect((await repo().load())!.revision).toBe(rev);
  });
});

describe.skipIf(!hasReal)('tables that two people make at the same moment', () => {
  it('are made once, also for one who looked for them before and then had to wait', async () => {
    const server = await real();
    const [first, second, holder] = await Promise.all([server.connect(), server.connect(), server.connect()]);
    try {
      expect(await tablesReady(second)).toBe(false);
      // Someone holds the lock until both stand in line, so that the order is known.
      await holder.query(`begin; select pg_advisory_xact_lock(hashtext('${SCHEMA}'))`);
      const waiting = async (n: number) => {
        await vi.waitFor(async () => expect((await server.sql("select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())")).length).toBe(n), { timeout: 5000 });
      };
      const one = setUpTables(first);
      await waiting(1);
      const two = setUpTables(second);
      await waiting(2);
      await holder.query('commit');
      await Promise.all([one, two]);
      expect(await tablesReady(second)).toBe(true);
    } finally {
      for (const c of [first, second, holder]) c.close();
      await server.stop();
    }
  }, 60_000);
});

describe.skipIf(!hasReal)('what only a real server can show', () => {
  let server: Server;
  beforeAll(async () => { server = await withTables(await real()); }, 60_000);
  afterAll(() => server?.stop());
  const repo = (name: string) => postgresRepository(name, { connect: () => server.connect(), user: 'me' });

  it('lets one of many saves at the same moment through, for a first save and for the next', async () => {
    const race = async (base: string) => {
      const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => repo('race').save(labelled(`${base} ${i}`), base)));
      const won = results.filter((r) => r.status === 'fulfilled');
      expect(won).toHaveLength(1);
      for (const r of results) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(ConflictError);
      const { revision } = (await repo('race').load())!;
      expect((won[0] as PromiseFulfilledResult<string>).value).toBe(revision);
      return revision;
    };
    await race(await race(EMPTY));
  });

  it('stores nothing of a save whose connection is cut in the middle', async () => {
    const rev = await repo('cut').save(old, EMPTY);
    const r = postgresRepository('cut', { user: 'me', connect: async () => {
      const c = await server.connect();
      let writes = 0;
      return { close: c.close, get lost() { return c.lost; }, query: async (sql, values) => {
        if (/^(insert|delete)/.test(sql) && ++writes === 2) await server.sql('select pg_terminate_backend($1::integer)', [(await c.query('select pg_backend_pid() as pid')).rows[0].pid]);
        return c.query(sql, values);
      } };
    } });
    await failure(r.save({ ...labelled('x'), signals: [], buses: [] }, rev));
    expect((await repo('cut').load())!.revision).toBe(rev);
  });

  it('gives the accounts and rights of docs/database.md what the page says, and keeps out who has the wrong password or no rights', async () => {
    // Accounts belong to the whole server, so the ones here get names of their own.
    const mark = `_${Date.now()}`;
    const doc = readFileSync(join(__dirname, '../docs/database.md'), 'utf8').replace(/\b(icd_editors|icd_readers|ann|bob)\b/g, `$1${mark}`);
    // By what is in them, as there are others.
    const blocks = [...doc.matchAll(/```sql\n([^]*?)```/g)].map((m) => m[1]);
    const block = (has: string) => { const found = blocks.filter((x) => x.includes(has)); expect([has, found.length]).toEqual([has, 1]); return found[0]; };
    const [accounts, rights, governed, question, rename] = [`create role ann${mark}`, 'grant usage on schema', 'grant icd_members to', 'select s.name, f.bus_name', `'Old name'`].map(block);
    const [ann, bob] = [`ann${mark}`, `bob${mark}`];
    expect(governed).toContain(`grant icd_members to ${ann}`);
    await server.sql(accounts);
    tidy.push(async () => { for (const r of [ann, bob, `icd_editors${mark}`, `icd_readers${mark}`]) { await server.sql(`drop owned by ${r}`); await server.sql(`drop role ${r}`); } });
    const as = (user: string, password: string, name = 'Demo') => postgresRepository(name, { user, connect: () => connect(server.at(name, user), password, { encryption: 'auto' }) });
    expect((await failure(as(bob, 'choose-another').load())).message).toMatch(/may not read the ICD Workbench tables/);
    await server.sql(rights);

    const rev = await as(ann, 'choose-a-password').save(old, EMPTY);
    expect((await as(bob, 'choose-another').load())!.revision).toBe(rev);
    expect((await failure(as(bob, 'choose-another').save(labelled('x'), rev))).message).toBe(`Nothing was written. The account "${bob}" may read this project but not change it.`);
    await as(ann, 'choose-a-password').save(labelled('edited'), rev);
    expect((await server.sql(`select saved_by from ${SCHEMA}.projects where name = 'Demo'`))[0].saved_by).toBe(ann);
    expect(Object.keys((await server.sql(question))[0])).toEqual(['name', 'bus_name', 'rate_hz']);

    const e = await failure(as(bob, 'Wrong-pw-88').load());
    expect(e).toBeInstanceOf(RefusedError);
    expect(e.message).toMatch(/did not accept the password/);
    expect(JSON.stringify([e.message, e.stack, { ...e }])).not.toContain('Wrong-pw-88');
    // Without a password the driver would look in the environment.
    vi.stubEnv('PGPASSWORD', 'choose-another');
    tidy.push(() => vi.unstubAllEnvs());
    expect(await failure(as(bob, '').load())).toBeInstanceOf(RefusedError);

    await server.sql(rename);
    expect(await server.sql(`select 1 from ${SCHEMA}.projects where name in ('Old name', 'New name')`)).toEqual([]);
  });
});
