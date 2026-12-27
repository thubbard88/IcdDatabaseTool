// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { kept } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { toFiles } from '../src/storage/jsonFiles';
import { JOURNAL, JsonRepository, type RepositoryOptions } from '../src/storage/jsonRepository';
import { sampleProject } from '../src/webview/model/sample';
import { writeFolder } from './folder';

/** Disks and moments that are seldom, and in which a change of a folder must lose nothing and must not be stuck. Issue #388, the review of package 4. */

const own = vi.hoisted(() => ({
  /** Asked before a file takes its place or is removed, at each try. */
  before: undefined as ((what: 'rename' | 'rm', file: string) => void) | undefined,
  /** Told what was read, before whoever asked for it goes on. */
  read: undefined as ((file: string) => Promise<void> | void) | undefined,
  /** As on a disk that knows only one time of a file, which any program can set. */
  oneTime: false,
}));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    readFile: async (file: string, how: 'utf8') => { try { return await fs.readFile(file, how); } finally { await own.read?.(file); } },
    rename: async (a: string, b: string) => { own.before?.('rename', b); return fs.rename(a, b); },
    rm: async (file: string, how: object) => { own.before?.('rm', file); return fs.rm(file, how); },
  };
});
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  type Done = (e: Error | null, s?: object) => void;
  return { ...fs, stat: (file: string, how: { bigint: true }, done: Done) => fs.stat(file, how, (e, s) => done(e, own.oneTime && s ? { dev: s.dev, ino: s.ino, size: s.size, mtimeNs: s.mtimeNs, ctimeNs: s.mtimeNs, ctimeMs: s.mtimeMs } : s)) };
});

const sample = kept(stored(sampleProject()));
const [GONE, OTHER] = ['ICD-DEV-9001', 'ICD-DEV-9002'];
const START: StoredProject = { ...sample, devices: [...sample.devices, ...[GONE, OTHER].map((id) => ({ ...sample.devices[0], id, name: `Extra ${id}`, title: `Extra ${id}`, ports: [] }))] };
const [FIRST, SECOND] = START.devices.map((d) => d.id);
const titled = (id: string, title: string) => ({ project: p }: { project: StoredProject }): StoredProject => ({ ...p, devices: p.devices.map((d) => (d.id === id ? { ...d, title } : d)) });
const without = (id: string) => ({ project: p }: { project: StoredProject }): StoredProject => ({ ...p, devices: p.devices.filter((d) => d.id !== id) });

let dir: string;
let ahead = 0;
const clock = Date.now.bind(Date);
const system = process.platform;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'icd-hard-'))); ahead = 0; vi.spyOn(Date, 'now').mockImplementation(() => clock() + ahead); writeFolder(dir, toFiles(START)); });
afterEach(() => { Object.assign(own, { before: undefined, read: undefined, oneTime: false }); Object.defineProperty(process, 'platform', { value: system }); vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const file = (id: string) => join(dir, 'devices', `${id}.json`);
const journal = () => existsSync(join(dir, JOURNAL));
const opened = async (options: RepositoryOptions = {}) => { const r = new JsonRepository(dir, options); const { project: known, revision: base } = (await r.load())!; return { r, known, base }; };
const titles = async () => { Object.assign(own, { before: undefined, read: undefined }); const p = (await new JsonRepository(dir).load())!.project; return Object.fromEntries(p.devices.map((d) => [d.id, d.title])); };

it.each(['change', 'save'] as const)('a file with another text and the size and times it had, on a disk that tells no more: a %s does not get stuck on it', async (how) => {
  own.oneTime = true;
  const time = new Date('2026-01-02T03:04:05Z');
  utimesSync(file(FIRST), time, time);
  const { r, known, base } = await opened();
  const text = readFileSync(file(FIRST), 'utf8');
  const theirs = text.replace(/"name": "./, '"name": "#');
  expect(theirs).not.toBe(text);
  writeFileSync(file(FIRST), theirs);
  utimesSync(file(FIRST), time, time);
  expect(statSync(file(FIRST)).size).toBe(Buffer.byteLength(text));
  if (how === 'change') {
    await r.change(titled(FIRST, 'mine'), { base, known });
    expect((await titles())[FIRST]).toBe('mine');
  } else await expect(r.save(titled(FIRST, 'mine')({ project: known }), base)).rejects.toThrow('changed since it was loaded');
  expect(readFileSync(file(FIRST), 'utf8')).toContain('"name": "#');
});

describe('on Windows, while an editor has the file open', () => {
  /** The first tries fail, and the editor stores its text before it lets go. */
  const editorAt = (what: 'rename' | 'rm', id: string) => {
    let tries = 0;
    own.before = (w, at) => {
      if (w !== what || at !== file(id) || !journal() || tries > 2) return;
      if (++tries === 2) writeFileSync(at, readFileSync(at, 'utf8').replace(/"title": "[^"]*"/, '"title": "by the editor"').replace(/^\{/, '{\n  "later": 7,'));
      throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    };
    return () => tries;
  };
  it('what it stores before it lets go is not written over', async () => {
    const { r, known, base } = await opened();
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const tries = editorAt('rename', FIRST);
    await r.change(({ project }) => titled(FIRST, 'mine')({ project }), { base, known });
    expect(tries()).toBe(3);
    expect(readFileSync(file(FIRST), 'utf8')).toContain('"later": 7');
  });
  it('nor is it removed with the file without a new look', async () => {
    const { r, known, base } = await opened();
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const tries = editorAt('rm', GONE);
    const seen: (string | undefined)[] = [];
    await r.change(({ project }) => { seen.push(project.devices.find((d) => d.id === GONE)?.title); return without(GONE)({ project }); }, { base, known });
    expect(tries()).toBe(3);
    expect(seen).toEqual([`Extra ${GONE}`, 'by the editor']);
  });
});

it('asleep right after the look at the lock: what the others stored meanwhile is not written over', async () => {
  const { r, known, base } = await opened();
  let state = 0;
  own.read = async (at) => {
    // Longer than a second, so that the lock is looked at again.
    if (state === 0 && journal()) { state = 1; ahead += 2000; return; }
    if (state !== 1 || !at.endsWith('.icd-lock')) return;
    state = 2;
    ahead += 60_000;
    const other = new JsonRepository(dir);
    const { project, revision } = (await other.load())!;
    // They finish this save by its journal, and take back what it did.
    await other.save(titled(FIRST, START.devices[0].title!)({ project }), revision);
  };
  const e = await r.change(titled(FIRST, 'mine'), { base, known }).then(() => undefined, (x: Error) => x);
  expect(state).toBe(2);
  expect(e?.message).toMatch(/taken over by another program/);
  expect((await titles())[FIRST]).toBe(START.devices[0].title);
});

it('ended while it took a save back, as an editor had been there: the rest is taken back at the next opening', async () => {
  const before = Object.fromEntries([FIRST, SECOND, OTHER].map((id) => [id, readFileSync(file(id), 'utf8')]));
  const after = Object.fromEntries([FIRST, SECOND, OTHER].map((id) => [id, before[id].replace(/"title": "[^"]*"/, '"title": "mine"')]));
  // The first was written and not taken back yet, the second is by the editor, the third was never written.
  writeFileSync(file(FIRST), after[FIRST]);
  writeFileSync(file(SECOND), before[SECOND].replace(/"title": "[^"]*"/, '"title": "by the editor"'));
  writeFileSync(join(dir, JOURNAL), JSON.stringify({ format: 5, direction: 'back', files: Object.fromEntries([FIRST, SECOND, OTHER].map((id) => [`devices/${id}.json`, { before: before[id], after: after[id] }])) }));
  const got = await titles();
  expect([got[FIRST], got[SECOND], got[OTHER]]).toEqual([START.devices[0].title, 'by the editor', `Extra ${OTHER}`]);
  expect(journal()).toBe(false);
});

it.skipIf(!existsSync(__filename.toUpperCase()))('a file that got its name in small letters is no longer one of the workbench, also where the folders are not listed again', async () => {
  const both: boolean[] = [];
  for (const many of [undefined, 1]) {
    writeFolder(dir, toFiles(START));
    ahead += 10_000;
    const { r, known, base } = await opened({ many });
    // How the folders stand is known from here on.
    const { stored: now } = await r.change(titled(SECOND, 'one'), { base, known });
    ahead += 10_000;
    renameSync(file(OTHER), join(dir, 'devices', 'was.tmp'));
    renameSync(join(dir, 'devices', 'was.tmp'), file(OTHER).replace(`${OTHER}.json`, `${OTHER.toLowerCase()}.json`));
    let there = true;
    await r.change(({ project }) => { there = project.devices.some((d) => d.id === OTHER); return titled(FIRST, 'mine')({ project }); }, { base: now.revision, known: now.project });
    rmSync(file(OTHER), { force: true });
    both.push(there);
  }
  expect(both).toEqual([false, false]);
});

it('a value that is always there was taken out of project.json: it says so as at opening, and writes nothing', async () => {
  const { r, known, base } = await opened();
  await r.change(titled(SECOND, 'one'), { base, known });
  const at = join(dir, 'project.json');
  const { nextRelease: _gone, ...rest } = JSON.parse(readFileSync(at, 'utf8')) as Record<string, unknown>;
  writeFileSync(at, JSON.stringify(rest, null, 2) + '\n');
  const e = await r.change(titled(FIRST, 'mine'), { base, known }).then(() => undefined, (x: Error) => x);
  expect(e?.message).toMatch(/^Nothing was written.*project\.json has no "nextRelease"/);
  expect(readFileSync(file(FIRST), 'utf8')).not.toContain('"mine"');
});

it.skipIf(!existsSync(__filename.toUpperCase()))('a file in small letters where a new one is to go: it is not written over, and the message names it', async () => {
  renameSync(file(OTHER), join(dir, 'devices', `${OTHER.toLowerCase()}.json`));
  const { r, known, base } = await opened();
  expect(known.devices.some((d) => d.id === OTHER)).toBe(false);
  const text = readFileSync(file(OTHER), 'utf8');
  await expect(r.change(({ project: p }) => ({ ...p, devices: [...p.devices, { ...START.devices.at(-1)!, title: 'new' }] }), { base, known })).rejects.toThrow(new RegExp(`^Nothing was written.*devices/${OTHER}\\.json`));
  expect(readFileSync(file(OTHER), 'utf8')).toBe(text);
});
