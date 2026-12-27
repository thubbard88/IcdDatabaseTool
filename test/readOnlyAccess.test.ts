// @vitest-environment node
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SessionHost } from '../src/extension/session';
import { JsonRepository } from '../src/storage/jsonRepository';
import type { Location } from '../src/storage/location';
import type { ToWebview } from '../src/storage/messages';
import { connect } from '../src/storage/postgresDriver';
import { RefusedError, setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY, UnreachableError, type Access, type ProjectRepository } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { checked, jsonRepository, postgresRepository } from './present';
import { hasReal, real, servers, type Server } from './postgresServer';
import { memoryStorage, type Storage } from './storages';
import { readFolder } from './folder';

/** What an account may do, as storage finds it out, and what the session makes of the answer. */

const tidy: (() => unknown)[] = [];
afterEach(async () => { for (const f of tidy.splice(0).reverse()) await f(); });
const project = sampleProject();
const edited: Project = { ...project, baselineLabel: 'edited' };

describe.each(servers)('the rights of an account on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());

  it('are to edit, for the account that made the tables, and before a project is there', async () => {
    const repository = postgresRepository('none yet', { connect: server.connect, user: 'me' });
    expect(await repository.access!()).toEqual({ edit: true });
  });
});

describe.each(servers)('a watch on %s', (_name, start) => {
  let server: Server;
  beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); await postgresRepository('air', { connect: server.connect, user: 'me' }).save(project, EMPTY); }, 60_000);
  afterAll(() => server?.stop());

  it('that is turned away while reading says that nothing can be edited', async () => {
    let turned = false;
    const connecting = async () => {
      const c = await server.connect();
      // The rights are answered, and the reading after them is turned away.
      return { close: () => c.close(), get lost() { return c.lost; }, query: (sql: string, values?: unknown[]) => (turned && !sql.includes('server_reads') ? Promise.reject(Object.assign(new Error('permission denied'), { code: '42501', severity: 'ERROR' })) : c.query(sql, values)) };
    };
    const repository = postgresRepository('air', { connect: connecting, user: 'me', pollMs: 10 });
    await repository.load();
    turned = true;
    const seen: Access[] = [];
    const watch = repository.watch!(() => {}, () => {}, undefined, (a) => seen.push(a));
    tidy.push(() => watch.dispose());
    await vi.waitFor(() => expect(seen).toContainEqual({ edit: false, why: expect.stringContaining('may not read') }));
  });
});

// The embedded engine has no sign-in of its own.
describe.runIf(hasReal)('the rights of accounts on a server', () => {
  let server: Server;
  const PASSWORD = 'a reader';
  beforeAll(async () => {
    server = await real();
    const c = await server.connect();
    await setUpTables(c);
    c.close();
    await postgresRepository('air', { connect: server.connect, user: 'postgres' }).save(project, EMPTY);
  }, 60_000);
  afterAll(() => server?.stop());

  let made = 0;
  async function account(...rights: string[]) {
    const name = `icd_ro_${process.pid}_${++made}`;
    await server.sql(`create role ${name} login password '${PASSWORD}'`);
    await server.sql(`grant usage on schema ${SCHEMA} to ${name}`);
    for (const right of rights) await server.sql(`grant ${right} on all tables in schema ${SCHEMA} to ${name}`);
    tidy.push(async () => { await server.sql(`drop owned by ${name}`); await server.sql(`drop role ${name}`); });
    const repository = (password = PASSWORD) => postgresRepository('air', { connect: () => connect(server.at('air', name), password, { encryption: 'auto' }), user: name, pollMs: 10 });
    return { name, repository };
  }

  it.each<[string, string[], boolean]>([
    ['read', ['select'], false],
    ['read and all but removing', ['select, insert, update'], false],
    ['read and write', ['select, insert, update, delete'], true],
  ])('of one that may %s', async (_said, rights, edit) => {
    const { name, repository } = await account(...rights);
    const access = await repository().access!();
    expect(access.edit).toBe(edit);
    if (!access.edit) expect(access.why).toBe(`You can read this project. Editing needs the right to edit. Ask whoever runs the database to give it to the account "${name}".`);
    expect((await repository().load())!.project.signals).toHaveLength(project.signals.length);
  });

  it('are to edit for the editors and only to read for the readers, set up as docs/database.md says', async () => {
    const editor = await account('select, insert, update, delete');
    await server.sql(`revoke insert, update, delete on ${SCHEMA}.meta from ${editor.name}`);
    expect(await editor.repository().access!()).toEqual({ edit: true });
    expect((await (await account('select')).repository().access!()).edit).toBe(false);
  });

  it('are only to read where the account may only read for now', async () => {
    const { name, repository } = await account('select, insert, update, delete');
    await server.sql(`alter role ${name} set default_transaction_read_only = on`);
    expect(await repository().access!()).toMatchObject({ edit: false, why: expect.stringContaining('only read at the moment') });
  });

  it('are seen to go, and to come back, while nothing else changes', async () => {
    const { name, repository } = await account('select, insert, update, delete');
    const open = repository();
    await open.load();
    const seen: Access[] = [];
    const watch = open.watch!(() => {}, () => {}, undefined, (a) => seen.push(a));
    tidy.push(() => watch.dispose());
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ edit: true }));
    await server.sql(`revoke update on all tables in schema ${SCHEMA} from ${name}`);
    await vi.waitFor(() => expect(seen.at(-1)?.edit).toBe(false));
    await server.sql(`grant update on all tables in schema ${SCHEMA} to ${name}`);
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ edit: true }));
    // Not even to read it any more.
    await server.sql(`revoke usage on schema ${SCHEMA} from ${name}`);
    await vi.waitFor(() => expect(seen.at(-1)?.edit).toBe(false));
  });

  it('are only to read without the use of the schema, whatever the tables give', async () => {
    const { name, repository } = await account('select, insert, update, delete');
    await server.sql(`revoke usage on schema ${SCHEMA} from ${name}`);
    expect(await repository().access!()).toMatchObject({ edit: false, why: expect.stringContaining('Editing needs the right to edit') });
  });

  it('are not known with a password that is refused, which is told as storage out of reach', async () => {
    const { repository } = await account('select');
    await expect(repository('wrong').access!()).rejects.toBeInstanceOf(RefusedError);
    const errors: Error[] = [];
    const seen: Access[] = [];
    const watch = repository('wrong').watch!(() => {}, (e) => errors.push(e), undefined, (a) => seen.push(a));
    tidy.push(() => watch.dispose());
    await vi.waitFor(() => expect(errors[0]).toBeInstanceOf(RefusedError));
    expect(seen).toEqual([]);
    await expect(repository('wrong').load()).rejects.toBeInstanceOf(RefusedError);
  });
});

const folderTest = describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0);
folderTest('the rights to a folder', () => {
  const folder = () => {
    const f = mkdtempSync(join(tmpdir(), 'icd-ro-'));
    tidy.push(() => { chmodSync(f, 0o755); rmSync(f, { recursive: true, force: true }); });
    return f;
  };

  it('are to edit while it takes new files, also in the folders in it', async () => {
    const f = folder();
    const repository = jsonRepository(f);
    expect(await repository.access!()).toEqual({ edit: true });
    await repository.save(project, EMPTY);
    expect(await repository.access!()).toEqual({ edit: true });
    const inner = join(f, readdirSync(f, { withFileTypes: true }).find((e) => e.isDirectory() && !e.name.startsWith('.'))!.name);
    chmodSync(inner, 0o555);
    tidy.push(() => chmodSync(inner, 0o755));
    expect(await repository.access!()).toMatchObject({ edit: false, why: expect.stringContaining('cannot be written') });
  });

  it('are only to read when it does not, and it still loads', async () => {
    const f = folder();
    await jsonRepository(f).save(project, EMPTY);
    chmodSync(f, 0o555);
    expect((await jsonRepository(f).access!()).edit).toBe(false);
    expect(await jsonRepository(f).load()).toBeDefined();
  });

  it('are not those of folders that hold nothing of the project', async () => {
    const f = folder();
    await jsonRepository(f).save(project, EMPTY);
    mkdirSync(join(f, 'lost+found'));
    chmodSync(join(f, 'lost+found'), 0o000);
    tidy.push(() => chmodSync(join(f, 'lost+found'), 0o755));
    expect(await jsonRepository(f).access!()).toEqual({ edit: true });
  });

  it.each(['committed/devices', 'integration/bindings'])('are those of %s', async (inner) => {
    const f = folder();
    await jsonRepository(f).save(project, EMPTY);
    mkdirSync(join(f, inner), { recursive: true });
    chmodSync(join(f, inner), 0o555);
    tidy.push(() => chmodSync(join(f, inner), 0o755));
    expect((await jsonRepository(f).access!()).edit).toBe(false);
  });

  it('are not asked again before the last question is answered', async () => {
    const f = folder();
    const repository = jsonRepository(f, { accessPollMs: 5 });
    await repository.save(project, EMPTY);
    const ask = vi.spyOn(JsonRepository.prototype, 'access').mockImplementation(() => new Promise<Access>(() => {}));
    tidy.push(() => ask.mockRestore());
    const watch = repository.watch!(() => {}, () => {}, undefined, () => {});
    tidy.push(() => watch.dispose());
    await new Promise((done) => setTimeout(done, 80));
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('are asked again while it is watched', async () => {
    const f = folder();
    const repository = jsonRepository(f, { accessPollMs: 10 });
    await repository.save(project, EMPTY);
    const seen: Access[] = [];
    const watch = repository.watch!(() => {}, () => {}, undefined, (a) => seen.push(a));
    tidy.push(() => watch.dispose());
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ edit: true }));
    chmodSync(f, 0o555);
    await vi.waitFor(() => expect(seen.at(-1)?.edit).toBe(false));
  });
});

/**
 * Before a save only the folder itself is asked about. What it writes in is asked about before anything is written, with the
 * words of the question about everything, which is the measure here.
 */
folderTest('a save asks about the folders that it writes in', () => {
  const within = (dir: string, below = ''): string[] => readdirSync(join(dir, below), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .flatMap((e) => { const name = below ? `${below}/${e.name}` : e.name; return [name, ...within(dir, name)]; });
  const changed = (before: Record<string, string>, after: Record<string, string>) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((n) => before[n] !== after[n]);
  const edit = (p: Project, i: number): Project => {
    const of = <T,>(xs: T[], change: (x: T) => T) => xs.map((x, k) => (k === i % xs.length ? change(x) : x));
    switch (i % 4) {
      case 0: return { ...p, signals: of(p.signals, (x) => ({ ...x, description: `edit ${i}` })) };
      case 1: return { ...p, devices: of(p.devices, (x) => ({ ...x, supplier: `edit ${i}` })) };
      case 2: return { ...p, mappings: of(p.mappings, (x) => ({ ...x, requirement: `edit ${i}` })) };
      default: return { ...p, devices: of(p.devices, (x) => ({ ...x, supplier: `edit ${i}` })), signals: of(p.signals, (x) => ({ ...x, description: `edit ${i}` })) };
    }
  };

  it.each(['save', 'change'] as const)('and writes nothing where one of them takes no new file: %s', async (way) => {
    const f = mkdtempSync(join(tmpdir(), 'icd-ro-'));
    const open: string[] = [];
    tidy.push(() => { for (const d of open) chmodSync(d, 0o755); rmSync(f, { recursive: true, force: true }); });
    const repository = jsonRepository(f);
    let revision = await repository.save(project, EMPTY);
    let now = (await repository.load())!.project;
    let s = way === 'save' ? 3 : 4;
    const roll = (n: number) => { s = (s * 48271) % 2147483647; return s % n; };
    const save = async (next: Project) => (way === 'save' ? repository.save(next, revision) : (await repository.change!(() => next, { base: revision, known: now })).stored.revision);
    let [refused, stored] = [0, 0];
    for (let i = 0; i < 120; i++) {
      const next = edit(now, i);
      const folders = ['', ...within(f)];
      // Half the time one of those that edits go into most.
      const shut = roll(2) ? folders[roll(folders.length)] : ['devices', 'software'][roll(2)];
      // What would be written, found out on a copy of the project that may be written.
      const before = readFolder(f);
      chmodSync(join(f, shut), 0o555);
      open.push(join(f, shut));
      const access = await repository.access!();
      expect(access.edit).toBe(false);
      let failed: string | undefined;
      try { revision = await save(next); } catch (e) { failed = (e as Error).message; }
      chmodSync(join(f, shut), 0o755);
      const written = changed(before, readFolder(f));
      // The top is where the lock and the journal go. A folder that a written file is in, or under, is one that it writes in.
      const inShut = (name: string) => shut === '' || name.startsWith(`${shut}/`);
      if (failed !== undefined) {
        refused += 1;
        expect(written).toEqual([]);
        if (shut !== '') expect(failed).toBe(`Nothing was written. ${(access as { why: string }).why} Your edits are still here.`);
        revision = await save(next);
        expect(changed(before, readFolder(f)).some(inShut), `${shut} was refused`).toBe(true);
      } else {
        stored += 1;
        expect(written.length).toBeGreaterThan(0);
        expect(written.filter(inShut), `written in ${shut}`).toEqual([]);
      }
      now = (await repository.load())!.project;
      expect(existsSync(join(f, '.icd-journal.json'))).toBe(false);
    }
    expect(refused).toBeGreaterThan(5);
    expect(stored).toBeGreaterThan(5);
  }, 60_000);

  it.each(['save', 'change'] as const)('and leaves an interrupted save as it is where it may not be finished: %s', async (way) => {
    const f = mkdtempSync(join(tmpdir(), 'icd-ro-'));
    tidy.push(() => { chmodSync(join(f, 'devices'), 0o755); rmSync(f, { recursive: true, force: true }); });
    const repository = jsonRepository(f);
    const revision = await repository.save(project, EMPTY);
    const known = (await repository.load())!.project;
    const name = 'devices/ICD-DEV-0001.json';
    const before = readFolder(f)[name];
    writeFileSync(join(f, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files: { 'buses.json': { before: readFolder(f)['buses.json'], after: `${readFolder(f)['buses.json']}\n` }, [name]: { before, after: `${before}\n` } } }));
    const held = readFolder(f);
    chmodSync(join(f, 'devices'), 0o555);
    const why = ((await repository.access!()) as { why: string }).why;
    const next = edit(known, 0);
    await expect(way === 'save' ? repository.save(next, revision) : repository.change!(() => next, { base: revision, known })).rejects.toThrow(`Nothing was written. ${why} Your edits are still here.`);
    expect(readFolder(f)).toEqual(held);
  });

  it('and a session says what it said before, and tells the page that it may only read', async () => {
    const f = mkdtempSync(join(tmpdir(), 'icd-ro-'));
    const open: string[] = [];
    tidy.push(() => { for (const d of open) chmodSync(d, 0o755); rmSync(f, { recursive: true, force: true }); });
    const first = jsonRepository(f);
    await first.save(project, EMPTY);
    const posts: ToWebview[] = [];
    const h = new SessionHost(() => ({ ...checked(jsonRepository(f)), watch: undefined }), { post: (m) => posts.push(m), ask: async () => undefined, error: (m) => { throw new Error(m); }, show: () => {}, reopen: () => {} },
      { known: 'me', need: async () => 'me' });
    tidy.push(() => h.closed());
    await h.start({ kind: 'folder', path: f });
    const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;
    const { session } = last('project');
    let { revision } = last('project');
    const opened = (await first.load())!.project;
    let version = 0;
    const save = () => h.receive({ type: 'save', session, version: ++version, base: revision, project: edit(opened, version % 2 ? 1 : 5) });
    // The folder itself, and one that the save writes in.
    for (const shut of [f, join(f, 'devices')]) {
      chmodSync(shut, 0o555);
      open.push(shut);
      const why = ((await first.access!()) as { why: string }).why;
      await save();
      expect(last('saveFailed').message).toBe(`Nothing was written. ${why} Your edits are still here.`);
      expect(last('access').readOnly).toBe(why);
      // Read only now, so all of it is asked, also where only a folder in it is shut.
      posts.length = 0;
      await save();
      expect(last('saveFailed').message).toBe(`Nothing was written. ${why} Your edits are still here.`);
      chmodSync(shut, 0o755);
      await save();
      expect(last('access').readOnly).toBeUndefined();
      revision = last('saved').revision;
    }
  });
});

describe('a session', () => {
  const WHY = 'You can read this project. Editing needs the right to edit.';
  const at: Location = { kind: 'folder', path: '/a' };
  let store: Storage;
  let posts: ToWebview[];
  let errors: string[];
  let access: () => Promise<Access>;
  let load: ((r: ProjectRepository) => ReturnType<ProjectRepository['load']>) | undefined;
  let tell: ((a: Access) => void) | undefined;

  const last = <T extends ToWebview['type']>(type: T) => posts.filter((m): m is Extract<ToWebview, { type: T }> => m.type === type).pop()!;
  async function started(pictured = false) {
    store = memoryStorage();
    store.put(project);
    posts = []; errors = []; tell = undefined;
    const picture = pictured ? await checked(store.open()).load() : undefined;
    const h = new SessionHost(() => {
      const r = checked(store.open());
      return {
        load: () => (load ? load(r) : r.load()), save: (...given) => r.save(...given), access: () => access(),
        watch: (_change, _error, _fine, onAccess) => { tell = onAccess; return { dispose: () => {} }; },
      };
    }, { post: (m) => posts.push(m), ask: async () => undefined, error: (m) => errors.push(m), show: () => {}, reopen: () => {} },
    { known: 'me', need: async () => 'me' }, undefined, undefined, undefined, picture && { find: async () => picture, keep: () => {} });
    await h.start(at);
    return h;
  }
  const save = async (h: SessionHost) => {
    const { session, revision } = last('project');
    await h.receive({ type: 'save', session, version: 1, base: revision, project: edited });
  };
  const stored = () => store.label();
  afterEach(() => { access = async () => ({ edit: true }); load = undefined; store?.dispose(); });
  beforeAll(() => { access = async () => ({ edit: true }); });

  it('says nothing about rights to edit', async () => {
    const h = await started();
    expect(last('project').readOnly).toBeUndefined();
    await save(h);
    expect(last('saved')).toBeDefined();
    expect(posts.filter((m) => m.type === 'access')).toEqual([]);
  });

  it('tells the page that it may only read, and writes nothing until the right is back', async () => {
    access = async () => ({ edit: false, why: WHY });
    const h = await started();
    expect(last('project').readOnly).toBe(WHY);
    await save(h);
    expect(last('saveFailed').message).toBe(`Nothing was written. ${WHY} Your edits are still here.`);
    expect(stored()).toBe(project.baselineLabel);
    expect(h.unsaved).toBe(true);
    access = async () => ({ edit: true });
    await save(h);
    expect(last('access').readOnly).toBeUndefined();
    expect(stored()).toBe('edited');
  });

  it('passes on a right that goes while it is open, and refuses the next save', async () => {
    const h = await started();
    access = async () => ({ edit: false, why: WHY });
    tell!({ edit: false, why: WHY });
    expect(last('access')).toMatchObject({ readOnly: WHY });
    await save(h);
    expect(last('saveFailed').message).toContain(WHY);
    expect(stored()).toBe(project.baselineLabel);
  });

  it('is not watched for ever when it is closed in the moment its check ends', async () => {
    const h = await started(true);
    const checked = new Promise<void>((done) => {
      posts.push = (m) => { if (m.type === 'checked') { void h.closed(); done(); } return Array.prototype.push.call(posts, m); };
    });
    await checked;
    await new Promise((done) => setTimeout(done));
    expect(tell).toBeUndefined();
  });

  it('asks again on a refresh', async () => {
    const h = await started();
    access = async () => ({ edit: false, why: WHY });
    await h.refresh();
    expect(last('access').readOnly).toBe(WHY);
  });

  it('keeps an edit that is made while it asks for the rights of the place being opened', async () => {
    const h = await started();
    let answer: ((a: Access) => void) | undefined;
    access = () => new Promise<Access>((done) => { answer = done; });
    const moving = h.switchTo({ kind: 'folder', path: '/b' });
    await vi.waitFor(() => expect(answer).toBeDefined());
    const { session, revision } = last('project');
    await h.receive({ type: 'draft', session, version: 1, base: revision, project: edited });
    answer!({ edit: true });
    // Asked what to do with the edit, and here nothing is chosen.
    expect(await moving).toBe(false);
    expect(h.unsaved).toBe(true);
  });

  it('shows the other place as read only when that is', async () => {
    const h = await started();
    access = async () => ({ edit: false, why: WHY });
    expect(await h.switchTo({ kind: 'folder', path: '/b' })).toBe(true);
    expect(last('project').readOnly).toBe(WHY);
  });

  it.each<[string, Error]>([['out of reach', new UnreachableError('away')], ['refusing the password', new RefusedError('not let in')]])('leaves editing on with storage %s, and tells the page of it', async (_said, error) => {
    const h = await started();
    access = async () => { throw error; };
    load = async () => { throw error; };
    await h.refresh();
    expect(last('storage').trouble).toEqual({ offline: true, message: error.message });
    expect(posts.filter((m) => m.type === 'access')).toEqual([]);
    await save(h);
    expect(last('saveFailed').message).toBe(error.message);
    expect(stored()).toBe(project.baselineLabel);
  });

  it('tells a page that starts afresh that storage is out of reach', async () => {
    access = async () => { throw new UnreachableError('away'); };
    await started();
    expect(last('project').readOnly).toBeUndefined();
    expect(last('storage').trouble).toEqual({ offline: true, message: 'away' });
  });

  it('opens to read only where the answer of storage cannot be used', async () => {
    access = async () => { throw new Error('odd'); };
    await started();
    expect(last('project').readOnly).toContain('cannot tell what you may do');
    expect(last('project').readOnly).toContain('odd');
  });

  it('that shows a picture tells of a refused password, without asking once more', async () => {
    let asked = 0;
    access = async () => { asked++; return { edit: true }; };
    load = async () => { throw new RefusedError('The database did not accept the password for "me".'); };
    await started(true);
    await vi.waitFor(() => expect(last('storage')?.trouble).toEqual({ offline: true, message: 'The database did not accept the password for "me".' }));
    expect(posts.filter((m) => m.type === 'access')).toEqual([]);
    expect(asked).toBe(0);
  });

  it('that shows a picture knows the rights before it counts it as checked', async () => {
    access = async () => ({ edit: false, why: WHY });
    await started(true);
    await vi.waitFor(() => expect(posts.some((m) => m.type === 'checked')).toBe(true));
    const types = posts.map((m) => m.type);
    expect(types.indexOf('access')).toBeLessThan(types.indexOf('checked'));
  });
});
