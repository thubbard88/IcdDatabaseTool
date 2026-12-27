// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { ConflictError } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { format2, readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** A folder has a file for each record. What was read is not read again, and new files are given to the disk together. */

const disk = vi.hoisted(() => ({ did: [] as string[], fail: (_what: string, _file: string): void => {} }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const note = (what: string, file: string) => { disk.did.push(`${what} ${file}`); disk.fail(what, file); };
  return {
    ...fs,
    readFile: async (file: string, how: 'utf8') => { note('read', file); return fs.readFile(file, how); },
    rm: async (file: string, how: object) => { note('rm', file); return fs.rm(file, how); },
    rename: async (a: string, b: string) => { note('rename', b); return fs.rename(a, b); },
    open: async (file: string, flags: string | number) => {
      const h = await fs.open(file, flags);
      return { writeFile: (text: string) => { note('write', file); return h.writeFile(text); }, sync: () => { note('sync', file); return h.sync(); }, close: () => h.close() };
    },
  };
});

const old = stored(sampleProject());
const edit = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-many-')); });
afterEach(() => { disk.fail = () => {}; vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
/** As if the files had been there for a while. */
const later = () => { const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + 60_000); };
const dataRead = () => disk.did.filter((x) => x.startsWith('read ') && !basename(x).startsWith('.icd') && existsSync(x.slice(5))).length;

describe('reading', () => {
  it('reads files nobody has touched for a while once, and new ones twice', async () => {
    writeFolder(dir, toFiles(old));
    const count = async () => { disk.did = []; await jsonRepository(dir).load(); return dataRead(); };
    const fresh = await count();
    later();
    expect(fresh).toBe(2 * await count());
  });

  it.each(['another text', 'a text of the same length, with the time of writing set back'])('refuses a save when somebody else wrote %s since', async (how) => {
    writeFolder(dir, toFiles(old));
    const file = join(dir, 'signals.json');
    const time = new Date('2026-01-02T03:04:05Z');
    utimesSync(file, time, time);
    later();
    const r = jsonRepository(dir);
    const { revision, project } = (await r.load())!;
    const text = readFileSync(file, 'utf8');
    const size = statSync(file).size;
    const wanted = how === 'another text' ? text.replace(/"name": "/, '"name": "Other ') : text.replace(/"name": "./, '"name": "#');
    expect(wanted).not.toBe(text);
    writeFileSync(file, wanted);
    if (how !== 'another text') { utimesSync(file, time, time); expect([statSync(file).size, statSync(file).mtimeMs]).toEqual([size, time.getTime()]); }
    await expect(r.save(edit(project, 0, 'ours'), revision)).rejects.toThrow(ConflictError);
    expect(readFileSync(file, 'utf8')).toBe(wanted);
  });
});

describe.runIf(process.platform === 'darwin')('writing on a Mac', () => {
  const convert = async () => { const r = jsonRepository(dir); const { revision, project } = (await r.load())!; disk.did = []; return r.save(edit(project, 0, 'ours'), revision); };
  it('has the disk keep all texts before the first file takes its place, with one flush, and all of it before the journal goes', async () => {
    writeFolder(dir, format2(old));
    await convert();
    const journal = disk.did.findIndex((x) => x.startsWith('rename') && x.endsWith('.icd-journal.json'));
    const did = disk.did.slice(journal + 1).filter((x) => !x.startsWith('read'));
    const at = (what: string) => did.flatMap((x, i) => (x.startsWith(what) ? [i] : []));
    // The journal, the texts, and which files there are.
    expect(at('sync')).toHaveLength(3);
    const [first, texts, last] = at('sync');
    expect([did[first], did[last]]).toEqual([`sync ${dir}`, `sync ${dir}`]);
    expect(at('rm').length).toBeGreaterThan(2);
    const gone = did.findIndex((x) => x.startsWith('rm') && x.endsWith('.icd-journal.json'));
    expect(last).toBeLessThan(gone);
    expect(Math.max(...at('rename'), ...at('rm').filter((i) => i < gone))).toBeLessThan(last);
    expect(first).toBeLessThan(Math.min(...at('write')));
    expect(gone).toBeGreaterThan(0);
    expect(at('write').length).toBe(at('rename').length);
    expect(at('write').length).toBeGreaterThan(20);
    expect(Math.max(...at('write'))).toBeLessThan(texts);
    expect(texts).toBeLessThan(Math.min(...at('rename')));
  });
  it.each(['write', 'sync', 'rename'])('goes back when a file cannot be written: %s', async (what) => {
    writeFolder(dir, format2(old));
    const before = readFolder(dir);
    let n = 0;
    let failed = false;
    let journals = 0;
    disk.fail = (did, file) => { if (did === 'rename' && file.endsWith('.icd-journal.json')) journals += 1; if (!failed && journals === 1 && did === what && !file.endsWith('.icd-journal.json') && (what === 'sync' ? file.includes('.icd-tmp') : ++n === 9)) { failed = true; throw new Error('disk full'); } };
    await expect(convert()).rejects.toThrow(/\.json could not be written: disk full\. The stored files are as they were/);
    expect(readFolder(dir)).toEqual(before);
  });
  it('writes through a link in the folder', async () => {
    writeFolder(dir, toFiles(old));
    const { symlinkSync, renameSync, lstatSync } = await import('node:fs');
    mkdirSync(join(dir, '.elsewhere'));
    renameSync(join(dir, 'signals.json'), join(dir, '.elsewhere/s.json'));
    symlinkSync(join(dir, '.elsewhere/s.json'), join(dir, 'signals.json'));
    const r = jsonRepository(dir);
    const { revision, project } = (await r.load())!;
    await r.save(edit(project, 0, 'Renamed'), revision);
    expect(lstatSync(join(dir, 'signals.json')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(dir, '.elsewhere/s.json'), 'utf8')).toContain('Renamed');
  });
});

describe.skipIf(process.platform === 'win32')('before the journal is taken away', () => {
  it('the disk has been told which files there are, also when one is only removed', async () => {
    writeFolder(dir, toFiles(old));
    const r = jsonRepository(dir);
    const { revision, project } = (await r.load())!;
    disk.did = [];
    await r.save({ ...project, devices: project.devices.slice(0, -1) }, revision);
    const did = disk.did.filter((x) => !x.startsWith('read'));
    const gone = did.findIndex((x) => x.startsWith('rm') && x.endsWith('.icd-journal.json'));
    const changed = did.flatMap((x, i) => (i < gone && /^(rename|rm) /.test(x) ? [i] : []));
    expect(did[changed.at(-1)!]).toMatch(/^rm .*devices/);
    expect(did.slice(changed.at(-1), gone)).toContain(`sync ${dir}`);
  });
  it('a disk that fails then leads back to the old state', async () => {
    writeFolder(dir, toFiles(old));
    const before = readFolder(dir);
    const r = jsonRepository(dir);
    const { revision, project } = (await r.load())!;
    let n = 0;
    disk.fail = (what, file) => { if (what === 'sync' && file === dir && ++n === 2) throw new Error('disk error'); };
    await expect(r.save(edit(project, 0, 'ours'), revision)).rejects.toThrow('The folder could not be written: disk error. The stored files are as they were.');
    expect(readFolder(dir)).toEqual(before);
  });
});
