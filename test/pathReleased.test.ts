// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileSet } from '../src/storage/jsonFiles';
import { replaceFile } from '../src/storage/jsonRepository';
import { setUpTables } from '../src/storage/postgresRepository';
import { SCHEMA } from '../src/storage/postgresTables';
import { EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project, SignalBinding } from '../src/webview/model/types';
import { readFolder, writeFolder } from './folder';
import { servers, type Server } from './postgresServer';
import { checked, fromFiles, jsonRepository, postgresRepository, toFiles } from './present';

/** What version 0.0.28 does with physical paths in the data, by its own code: section 12 of docs/design/signal-bindings.md. */

const ROOT = resolve(__dirname, '..');
const RELEASED = 'bf504d24'; // 0.0.28
const FIXTURE = join(__dirname, 'fixtures/released/0.0.27');
const MARKER = 'integration/integration.json';
const history = (() => { try { execFileSync('git', ['cat-file', '-e', `${RELEASED}^{commit}`], { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } })();

/** Stops the program after so many files, each put in place by a rename or removed. */
const at = vi.hoisted(() => ({ files: 0, stop: Infinity }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const live = <A extends unknown[], T>(work: (...a: A) => Promise<T>, counts = false) => async (...a: A): Promise<T> => {
    if (at.files >= at.stop) throw new Error('stopped');
    if (counts) at.files += 1;
    return work(...a);
  };
  return { ...fs, writeFile: live(fs.writeFile), mkdir: live(fs.mkdir), rmdir: live(fs.rmdir), link: live(fs.link), rename: live(fs.rename, true), rm: live(fs.rm, true) };
});

interface Old { load(): Promise<{ project: any; revision: string }>; save(p: object, base: string): Promise<string>; conversion?(p?: object): Promise<string | undefined> }
interface Program { JsonRepository: new (dir: string, o: object) => Old; PostgresRepository: new (name: string, o: object) => Old; inMemory: (r: Old, a: unknown, b: unknown) => Old; opened: unknown; kept: unknown; bindingsInUse(p: object): SignalBinding[] }

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-path-old-')); });
afterEach(() => { at.stop = Infinity; rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const repo = (options = {}) => checked(jsonRepository(dir, options));
const stored = (files: FileSet) => Object.fromEntries(Object.entries(files).filter(([n]) => !n.startsWith('.') && !n.includes('.icd-tmp-')));
const only = (files: FileSet, part: string) => Object.fromEntries(Object.entries(files).filter(([n]) => n.startsWith(part)));
const SENT = { frameId: 'ICD-PHY-0301-F1' };
/** The folder of 0.0.27 with its only binding at one path, and a second one for the other path of that value. */
const twoPaths = (format: number): FileSet => {
  const files = readFolder(FIXTURE);
  const name = Object.keys(files).find((n) => n.startsWith('integration/bindings/'))!;
  const [b] = JSON.parse(files[name]).signalBindings;
  return { ...files, [MARKER]: `{ "format": ${format} }\n`, [name]: JSON.stringify({ signalBindings: [{ ...b, ...SENT }, { ...b, frameId: 'ICD-PHY-0302-F1', id: 'ICD-BND-999999', path: 'HIL_2' }] }) };
};

describe.skipIf(!history && !(process.env.CI && process.platform === 'linux'))('version 0.0.28', () => {
  let work: string;
  let old: Program;
  const oldFolder = () => old.inMemory(new old.JsonRepository(dir, {}), old.opened, old.kept);
  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'icd-0.0.28-'));
    const at28 = join(work, 'v');
    mkdirSync(at28);
    writeFileSync(join(work, 'v.tar'), execFileSync('git', ['archive', RELEASED, 'src', 'package.json'], { cwd: ROOT, maxBuffer: 1e9 }));
    execFileSync('tar', ['-xf', join(work, 'v.tar'), '-C', at28]);
    writeFileSync(join(at28, 'all.ts'), `
export { JsonRepository } from './src/storage/jsonRepository';
export { PostgresRepository } from './src/storage/postgresRepository';
export { inMemory } from './src/storage/inMemory';
export { opened, kept } from './src/storage/records';
export { bindingsInUse } from './src/webview/lib/bindings/follow';
`);
    const { build } = await import('esbuild');
    await build({ entryPoints: [join(at28, 'all.ts')], outfile: join(work, 'old.cjs'), bundle: true, platform: 'node', format: 'cjs', nodePaths: [join(ROOT, 'node_modules')], logLevel: 'error', logOverride: { 'import-is-undefined': 'silent' } });
    old = createRequire(__filename)(join(work, 'old.cjs')) as Program;
  }, 60_000);
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('refuses a folder in format 5 whose variables have paths, and leaves it alone', async () => {
    cpSync(FIXTURE, dir, { recursive: true });
    const seen = await oldFolder().load();
    const got = (await repo().load())!;
    await repo().save({ ...got.project, mappings: got.project.mappings.map((m, i) => (i ? m : { ...m, unassigned: true })) }, got.revision);
    const before = readFolder(dir);
    await expect(oldFolder().load()).rejects.toThrow(/format 5, written by a newer version/);
    // It had it open from before.
    await expect(oldFolder().save(seen.project, seen.revision)).rejects.toThrow(/format 5/);
    expect(stored(readFolder(dir))).toEqual(stored(before));
  });

  it('opens and saves the design beside integration data of format 2, shows no targets and leaves the files to the byte', async () => {
    writeFolder(dir, twoPaths(2));
    const before = readFolder(dir);
    const r = oldFolder();
    const { project, revision } = await r.load();
    expect([project.integrationNewer, project.targets, project.signalBindings, project.configurations]).toEqual([2, undefined, undefined, undefined]);
    await r.save({ ...project, nextRelease: 'BY 0.0.28' }, revision);
    const after = readFolder(dir);
    expect(only(after, 'integration/')).toEqual(only(before, 'integration/'));
    expect(JSON.parse(after['project.json'])).toMatchObject({ formatVersion: 4, nextRelease: 'BY 0.0.28' });
    // Today's version has both names back.
    expect((await repo().load())!.project.signalBindings!.map((b) => [b.path, b.frameId])).toEqual(expect.arrayContaining([['HIL_1', 'ICD-PHY-0301-F1'], ['HIL_2', 'ICD-PHY-0302-F1']]));
  });

  it('would take two paths under format 1 for one value with two names, so the save of today writes a 2', async () => {
    writeFolder(dir, twoPaths(1));
    const { project } = await oldFolder().load();
    const both = old.bindingsInUse(project);
    expect(both.map((b) => `${b.target} ${b.device} ${b.signalId} ${b.subscriptionId}`).filter((x, i, all) => all.indexOf(x) === i)).toHaveLength(1);
    expect(both).toHaveLength(2);
    const got = (await repo().load())!;
    await repo().save({ ...got.project, nextRelease: 'X' }, got.revision);
    expect(JSON.parse(readFolder(dir)[MARKER])).toEqual({ format: 2 });
  });

  describe.each(servers)('with a database, on %s', (_name, start) => {
    let server: Server;
    beforeAll(async () => { server = await start(); const c = await server.connect(); await setUpTables(c); c.close(); }, 60_000);
    afterAll(async () => { await server?.stop(); });
    it('refuses the project with a path in a variable and leaves it, and opens and saves the others', async () => {
      const base = fromFiles(toFiles(sampleProject()));
      const now = (name: string) => checked(postgresRepository(name, { connect: () => server.connect(), user: 'me' }));
      const then = (name: string) => old.inMemory(new old.PostgresRepository(name, { connect: () => server.connect(), user: 'old' }), old.opened, old.kept);
      for (const name of ['shut', 'other']) await now(name).save(base, EMPTY);
      const seen = await then('shut').load();
      const got = (await now('shut').load())!;
      const with_ = { ...got.project, mappings: got.project.mappings.map((m, i) => (i ? m : { ...m, subscriptionId: 'ICD-SUB-0142-0004', frameId: 'ICD-PHY-0301-F1', port: 'P1' })) };
      const revision = await now('shut').save(with_, got.revision);
      await expect(then('shut').load()).rejects.toThrow(/format 5.*newer version/);
      await expect(then('shut').save({ ...seen.project, nextRelease: 'OLD' }, seen.revision)).rejects.toThrow(/format 5.*newer version/);
      const still = (await now('shut').load())!;
      expect([still.revision, still.project.mappings]).toEqual([revision, with_.mappings]);
      const other = await then('other').load();
      await then('other').save({ ...other.project, nextRelease: 'OLD' }, other.revision);
      expect((await now('other').load())!.project.nextRelease).toBe('OLD');
    });
    it('opens the design beside bindings of format 2 in a database, shows no targets and leaves the rows', async () => {
      const files = twoPaths(1);
      const full = fromFiles(files);
      const now = checked(postgresRepository('bound', { connect: () => server.connect(), user: 'me' }));
      await now.save(full, EMPTY);
      const rows = () => server.sql(`select r.kind, r.id, r.data::text as data from ${SCHEMA}.integration_records r join ${SCHEMA}.projects p on p.id = r.project_id where p.name = 'bound' order by 1, 2`);
      const before = await rows();
      expect(before.find((r) => r.kind === 'format')!.data).toMatch(/"format": ?2/);
      const r = old.inMemory(new old.PostgresRepository('bound', { connect: () => server.connect(), user: 'old' }), old.opened, old.kept);
      const { project, revision } = await r.load();
      expect([project.integrationNewer, project.signalBindings]).toEqual([2, undefined]);
      await r.save({ ...project, nextRelease: 'OLD' }, revision);
      expect(await rows()).toEqual(before);
    });
  });
});

describe('the save that raises the format of integration data', () => {
  const change = (p: Project): Project => ({ ...p, nextRelease: 'NEXT', targets: p.targets!.map((t) => ({ ...t, description: 'changed' })), signalBindings: p.signalBindings!.map((b) => ({ ...b, unassigned: true })) });
  const settled = async () => {
    cpSync(FIXTURE, dir, { recursive: true });
    const got = (await repo().load())!;
    await repo().save({ ...got.project, nextRelease: 'START' }, got.revision);
  };
  it.each([[true], [false]])('is finished whole after it was stopped at any file, where the folder was converted before: %s', async (converted) => {
    const start = async () => { rmSync(dir, { recursive: true, force: true }); if (converted) await settled(); else cpSync(FIXTURE, dir, { recursive: true }); };
    await start();
    const was = stored(readFolder(dir));
    expect(JSON.parse(was[MARKER])).toEqual({ format: 1 });
    const { project, revision } = (await repo().load())!;
    Object.assign(at, { files: 0, stop: Infinity });
    await repo().save(change(project), revision);
    const steps = at.files;
    const done = stored(readFolder(dir));
    expect(JSON.parse(done[MARKER])).toEqual({ format: 2 });
    expect(steps).toBeGreaterThan(4);
    const seen = new Set<string>();
    for (let stop = 0; stop < steps; stop++) {
      await start();
      const got = (await repo().load())!;
      Object.assign(at, { files: 0, stop });
      await repo().save(change(got.project), got.revision).catch(() => {});
      at.stop = Infinity;
      rmSync(join(dir, '.icd-lock'), { force: true });
      const back = (await repo().load())!;
      const files = stored(readFolder(dir));
      const whole = back.project.nextRelease === 'NEXT';
      seen.add(String(whole));
      expect(files, `${stop}`).toEqual(whole ? done : was);
      expect(back.project.signalBindings!.some((b) => b.unassigned)).toBe(whole);
    }
    expect([...seen].sort()).toEqual(['false', 'true']);
  }, 60_000);
  it('puts all back when a file cannot be written, with the number that was there', async () => {
    await settled();
    const was = stored(readFolder(dir));
    const got = (await repo().load())!;
    const full = (file: string, text: string) => (file.endsWith('project.json') && text.includes('NEXT') ? Promise.reject(new Error('disk full')) : replaceFile(file, text));
    await expect(repo({ replace: full }).save(change(got.project), got.revision)).rejects.toThrow(/as they were/);
    expect(stored(readFolder(dir))).toEqual(was);
  });
});
