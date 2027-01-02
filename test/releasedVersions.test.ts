// @vitest-environment node
import { withBlocks } from './blocks/fixture';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyProject } from '../src/storage/copyProject';
import type { FileSet } from '../src/storage/jsonFiles';
import { replaceFile, type RepositoryOptions } from '../src/storage/jsonRepository';
import { named, stored } from '../src/core/stored/names';
import { setUpTables } from '../src/storage/postgresRepository';
import { exportProblem } from '../src/core/baselines';
import { pendingChanges } from '../src/core/changes';
import { runChecks } from '../src/core/checks';
import { historyProblems } from '../src/core/commits';
import type { Project } from '../src/core/model/types';
import { embedded, type Server } from './postgresServer';
import { readFolder } from './folder';
import { checked, jsonRepository, postgresRepository } from './present';

/**
 * Folders as versions that were handed out wrote them, made with the code of then by scripts/oldVersions.mjs. From 0.0.15
 * on they hold two commits and the release T1 of that version, and an edit that is not committed.
 */
const RELEASED = join(__dirname, 'fixtures/released');
const VERSIONS = readdirSync(RELEASED).sort();

/** Stops the program after so many files: each is put in place by a rename, or removed. Nothing after that is done, not even tidying up. */
const at = vi.hoisted(() => ({ files: 0, stop: Infinity }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const live = <A extends unknown[], T>(work: (...a: A) => Promise<T>, counts = false) => async (...a: A): Promise<T> => {
    if (at.files >= at.stop) throw new Error('stopped');
    if (counts) at.files += 1;
    return work(...a);
  };
  return {
    ...fs, writeFile: live(fs.writeFile), mkdir: live(fs.mkdir), rmdir: live(fs.rmdir), link: live(fs.link), rename: live(fs.rename, true), rm: live(fs.rm, true),
    // Forcing each file onto the disk takes most of the time, and only matters when the power goes.
    open: async (file: string, flags: string) => { const h = await live(fs.open)(file, flags); return { writeFile: (text: string) => h.writeFile(text), sync: async () => {}, close: () => h.close() }; },
  };
});

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-released-')); });
afterEach(() => { at.stop = Infinity; rmSync(dir, { recursive: true, force: true }); });
const content = () => readFolder(dir);
/** Without the half-made files of a program that was stopped. */
const tidy = (files: FileSet) => Object.fromEntries(Object.entries(files).filter(([n]) => !n.includes('.icd-tmp-')));
const repo = (options: RepositoryOptions = {}) => checked(jsonRepository(dir, options));
const changed = (a: FileSet, b: FileSet) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => a[n] !== b[n]);
const restore = (v: string) => { rmSync(dir, { recursive: true, force: true }); cpSync(join(RELEASED, v), dir, { recursive: true }); };
/** An edit as the screens make it. */
const edit = (p: Project): Project => stored({ ...named(p), signals: named(p).signals.map((s, i) => (i === 2 ? { ...s, description: 'After the upgrade.' } : s)) });
/** What a person would miss if it were lost. */
const kept = (p: Project) => {
  const v = named(p);
  return {
    methods: v.samplingMethods?.map((m) => [m.id, m.label, m.delay, m.error]),
    signals: v.signals.map((s) => [s.id, s.name]), roles: v.roles, devices: v.devices.map((d) => d.id), buses: v.buses.map((b) => b.name),
    commits: v.history.map((c) => [c.rev, c.message, c.author, c.date]), baselines: v.baselines.map((b) => [b.label, b.state, b.checksum, b.actor]),
    findings: runChecks(v).findings.map((f) => [f.item, f.level, f.text]), problems: historyProblems(v),
  };
};

it('there is a folder of every version that wrote something else than the one before', () => expect(VERSIONS).toEqual(['0.0.10', '0.0.12', '0.0.15', '0.0.16', '0.0.18', '0.0.20', '0.0.22', '0.0.24', '0.0.27']));

describe.each(VERSIONS)('a folder of version %s', (version) => {
  const commits = ['0.0.10', '0.0.12'].includes(version) ? 0 : 2;

  it('opens with its commits, its release and the edit that was not committed, and is not written', async () => {
    restore(version);
    const before = content();
    const { project, warning } = (await repo().load())!;
    expect(content()).toEqual(before);
    expect(warning).toBeUndefined();
    const v = named(project);
    expect(v.signals[1].description).toBe(commits ? 'Not committed.' : 'Edited in the old version.');
    expect(v.history.filter((c) => c.author === 'Test Engineer').map((c) => c.message)).toEqual(commits ? ['Second commit', 'First commit'] : []);
    expect(v.samplingMethods?.some((m) => m.id === 'own') ?? false).toBe(version === '0.0.12');
    expect(historyProblems(v)).toEqual([]);
    if (commits) {
      expect(v.baselines[0]).toMatchObject({ label: 'T1', state: 'Released' });
      expect(exportProblem(v.baselines[0])).toBeUndefined();
      expect(pendingChanges(v)).toHaveLength(1);
    }
  });

  it('is upgraded by the first save, which adds the edit and nothing else', async () => {
    restore(version);
    const r = repo();
    const { project, revision } = (await r.load())!;
    await r.save(edit(project), revision);
    expect(JSON.parse(content()['project.json']).formatVersion).toBe(5);
    const back = (await repo().load())!.project;
    expect(kept(back)).toEqual(kept(project));
    expect(back).toEqual(edit(project));
    if (commits) expect(exportProblem(named(back).baselines[0])).toBeUndefined();
  });

  it('is the old one or the new one when the upgrade stops at any file, and the next try finishes it', async () => {
    restore(version);
    const before = content();
    const { project, revision } = (await repo().load())!;
    const target = edit(project);
    at.files = 0;
    await repo().save(target, revision);
    const all = at.files;
    const done = content();
    // From format 4 only the files of variables move; before that nearly every file does.
    expect(all).toBeGreaterThan(changed(before, done).length);
    for (let n = 0; n < all; n++) {
      restore(version);
      Object.assign(at, { files: 0, stop: n });
      // Only the lock is left to be removed at the last one, and the save is stored by then.
      if (n === all - 1) await repo().save(target, revision);
      else await expect(repo().save(target, revision)).rejects.toThrow('stopped');
      at.stop = Infinity;
      // What the lock of a program that is gone comes to after a while.
      rmSync(join(dir, '.icd-lock'), { force: true });
      const again = (await repo().load())!;
      expect(again.warning).toBeUndefined();
      expect(tidy(content())).toEqual(n ? done : before);
      if (n % 10 && all > 20) continue;
      await repo().save(target, again.revision);
      expect(tidy(content())).toEqual(done);
    }
  }, 180_000);

  it('is as it was when the disk is full during the upgrade', async () => {
    restore(version);
    const before = content();
    const { project, revision } = (await repo().load())!;
    const files = version >= '0.0.24' ? [1, 3, 4] : [1, 5, 40];
    for (const at of files) {
      let n = 0;
      const full = repo({ replace: async (file, text) => { if (++n === at) throw new Error('disk full'); await replaceFile(file, text); } });
      await expect(full.save(edit(project), revision)).rejects.toThrow(/disk full.*The stored files are as they were/);
      expect(content()).toEqual(before);
    }
  });
});

/** Their code is taken from the history, which a copy without it does not have. CI has it on Linux. */
const history = (() => { try { execFileSync('git', ['cat-file', '-e', 'a133118^{commit}'], { cwd: __dirname, stdio: 'ignore' }); return true; } catch { return false; } })();
describe.skipIf(!history && !(process.env.CI && process.platform === 'linux'))('the versions of then', () => {
  const said = (...folders: string[]) => execFileSync(process.execPath, [join(__dirname, '../scripts/oldVersions.mjs'), 'open', ...folders], { encoding: 'utf8' }).trim().split('\n').map((x) => x.split(': '));
  const convert = async (from = '0.0.15') => { restore(from); const { project, revision } = (await repo().load())!; await repo().save(edit(project), revision); };

  it('refuse a folder of today, and write nothing', async () => {
    await convert();
    const all = said(dir);
    expect(all.map(([v]) => v)).toEqual(['0.0.10', '0.0.11', '0.0.12', '0.0.13', '0.0.14', '0.0.15', '0.0.16', '0.0.18', '0.0.20', '0.0.21', '0.0.22', '0.0.23', '0.0.24', '0.0.25', '0.0.26', '0.0.27', '0.0.28']);
    for (const [v, ...text] of all) expect(text.join(': '), v).toMatch(/^refused\. (messages\.json is missing|The data is in format 5, written by a newer version).* Nothing was written\.$/);
  }, 120_000);

  it('refuse a folder with blocks of software, and write nothing', async () => {
    await repo().save(withBlocks(), 'empty');
    const before = content();
    expect(JSON.parse(before['project.json']).needs).toEqual(['software-blocks']);
    for (const [v, ...text] of said(dir)) expect(text.join(': '), v).toMatch(/^refused\. (messages\.json is missing|The data is in format \d+, written by a newer version).* Nothing was written\.$/);
    expect(content()).toEqual(before);
  }, 120_000);

  it('from 0.0.15 on do not save over one that was converted while they had it open', async () => {
    await convert();
    const all = said(dir, join(RELEASED, '0.0.15'));
    expect(all.map(([v]) => v)).toEqual(['0.0.15', '0.0.16', '0.0.18', '0.0.20', '0.0.21', '0.0.22', '0.0.23', '0.0.24', '0.0.25', '0.0.26', '0.0.27', '0.0.28']);
    for (const [v, ...text] of all) expect(text.join(': '), v).toMatch(/^refused\. .* Nothing was written\.$/);
  }, 120_000);

  it.each(['0.0.24', '0.0.27'])('of format 4 do not save over a folder of %s that was converted while they had it open', async (from) => {
    await convert(from);
    const all = said(dir, join(RELEASED, from)).filter(([v]) => v >= from);
    expect(all.map(([v]) => v)).toEqual(['0.0.24', '0.0.25', '0.0.26', '0.0.27', '0.0.28'].filter((v) => v >= from));
    for (const [v, ...text] of all) expect(text.join(': '), v).toMatch(/^refused\. The data is in format 5, written by a newer version.* Nothing was written\.$/);
  }, 120_000);

  it('refuse a folder with integration data, and a conversion or save of it that was interrupted, and write nothing', async () => {
    await convert('0.0.27');
    for (const [v, ...text] of said(dir)) expect(text.join(': '), v).toMatch(/^refused\. (messages\.json is missing|The data is in format 5).* Nothing was written\.$/);
    // A journal with files of integration data says 5, which 0.0.27 takes for its own. The format in project.json stops it.
    for (const stop of [1, 4]) {
      restore('0.0.27');
      const { project, revision } = (await repo().load())!;
      const next = { ...edit(project), targets: project.targets!.map((t) => ({ ...t, description: 'Changed.' })) };
      Object.assign(at, { files: 0, stop });
      await expect(repo().save(next, revision)).rejects.toThrow('stopped');
      at.stop = Infinity;
      rmSync(join(dir, '.icd-lock'), { force: true });
      expect(JSON.parse(content()['.icd-journal.json'])).toMatchObject({ format: 5 });
      for (const [v, ...text] of said(dir).filter(([x]) => x >= '0.0.24')) expect(text.join(': '), v).toMatch(/^refused\. The data is in format 5.* Nothing was written\.$/);
      expect((await repo().load())!.project.targets![0].description).toBe('Changed.');
    }
  }, 240_000);
});

describe('in a database', () => {
  let server: Server;
  beforeAll(async () => { server = await embedded(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
  afterAll(() => server?.stop());
  it.each(VERSIONS)('a folder of version %s arrives whole, and comes back whole', async (version) => {
    restore(version);
    const project = (await repo().load())!.project;
    const db = checked(postgresRepository(version, { connect: () => server.connect(), user: 'me' }));
    await copyProject(repo(), db);
    const out = checked(jsonRepository(join(dir, 'out')));
    await copyProject(db, out);
    expect(kept((await out.load())!.project)).toEqual(kept(project));
  });
});
