// @vitest-environment node
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { replaceFile } from '../src/storage/jsonRepository';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { stored } from '../src/core/stored/names';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-repo-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sample = sampleProject();
const old = stored(sample);
/** Differs from the sample in four files. */
const next: Project = stored({
  ...sample, baselineLabel: 'new', signals: sample.signals.map((s, i) => (i ? s : { ...s, description: 'new' })),
  buses: sample.buses.map((b, i) => (i ? b : { ...b, loadLimitPct: 44 })), roles: { ...sample.roles, 'ICD-MSG-0170': { EICAS: 'P', DCU: 'S' } },
});
const CHANGED = Object.keys({ ...toFiles(old), ...toFiles(next) }).filter((n) => toFiles(old)[n] !== toFiles(next)[n]);
const put = (p: Project) => writeFolder(dir, toFiles(p));
const disk = () => Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !n.startsWith('.')));
const leftovers = () => readdirSync(dir).filter((n) => n.startsWith('.icd'));
const repo = (options = {}) => jsonRepository(dir, { settleMs: 5, ...options });

it('the fixture changes several files', () => expect(CHANGED).toHaveLength(4));

describe('load', () => {
  it('starts empty only when there is nothing at all', async () => {
    expect(await repo().load()).toBeUndefined();
    expect(await jsonRepository(join(dir, 'not-there')).load()).toBeUndefined();
    writeFileSync(join(dir, 'signals.json'), '[]');
    await expect(repo().load()).rejects.toThrow('project.json is missing.');
  });
  // Nobody is refused by these rights on Windows, nor is root.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('reports a file it may not read, and does not call it missing', async () => {
    put(old);
    chmodSync(join(dir, 'buses.json'), 0o000);
    await expect(repo().load()).rejects.toThrow(/buses\.json could not be read/);
    chmodSync(join(dir, 'buses.json'), 0o644);
    expect((await repo().load())!.project).toEqual(old);
  });
});

describe('save', () => {
  it('writes a new project into an empty folder and saves on from its own revision', async () => {
    const r = repo();
    const a = await r.save(old, EMPTY);
    expect((await r.load())!.revision).toBe(a);
    const b = await r.save(next, a);
    expect(b).not.toBe(a);
    expect(disk()).toEqual(toFiles(next));
    expect(leftovers()).toEqual([]);
  });

  it.each(CHANGED.map((n, i) => [i + 1, n]))('puts everything back when write %i, of %s, fails; the same save then works', async (_i, name) => {
    put(old);
    let broken = true;
    const r = repo({ replace: async (file: string, text: string) => { if (broken && file.endsWith(normalize(String(name))) && text === toFiles(next)[name]) throw new Error('disk full'); await replaceFile(file, text); } });
    const { revision } = (await r.load())!;
    await expect(r.save(next, revision)).rejects.toThrow(new RegExp(`${name} could not be written: disk full.*as they were`));
    expect(disk()).toEqual(toFiles(old));
    broken = false;
    await r.save(next, revision);
    expect((await repo().load())!.project).toEqual(next);
  });

  it.each(CHANGED.map((n, i) => [i + 1, n]))('finishes the job after stopping dead at write %i', async (_i, name) => {
    put(old);
    // From this file on nothing can be written, not even to undo: as if the program had been killed.
    let dead = false;
    const r = repo({ replace: async (file: string, text: string) => { if (file.endsWith(normalize(String(name)))) dead = true; if (dead) throw new Error('killed'); await replaceFile(file, text); } });
    const { revision } = (await r.load())!;
    await expect(r.save(next, revision)).rejects.toThrow(/killed/);
    const back = (await repo().load())!.project;
    expect([toFiles(old), toFiles(next)]).toContainEqual(toFiles(back));
    expect(leftovers()).toEqual([]);
  });

  it('completes a save whose journal was written and nothing more', async () => {
    put(old);
    const files = Object.fromEntries(CHANGED.map((n) => [n, { before: toFiles(old)[n] ?? null, after: toFiles(next)[n] }]));
    writeFileSync(join(dir, CHANGED[0]), toFiles(next)[CHANGED[0]]);
    writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files }));
    expect((await repo().load())!.project).toEqual(next);
  });

  it('does not undo a checkout that came after an interrupted save', async () => {
    put({ ...old, baselineLabel: 'checked out' });
    writeFileSync(join(dir, '.icd-journal.json'), JSON.stringify({ direction: 'forward', files: { 'project.json': { before: toFiles(old)['project.json'], after: toFiles(next)['project.json'] } } }));
    const got = (await repo().load())!;
    expect(got.project.baselineLabel).toBe('checked out');
    expect(got.warning).toMatch(/project\.json has been changed since/);
    expect(leftovers()).toHaveLength(1);
  });

  it('refuses to write over a checkout made while editing, whatever the watcher has seen', async () => {
    put(old);
    const r = repo();
    const { revision } = (await r.load())!;
    put({ ...old, baselineLabel: 'checked out' });
    const before = disk();
    const e = await r.save(next, revision).catch((x) => x);
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.stored.project.baselineLabel).toBe('checked out');
    expect(disk()).toEqual(before);
  });

  it('lets one of two writers through and tells the other', async () => {
    put(old);
    const [a, b] = [repo(), repo()];
    const { revision } = (await a.load())!;
    const results = await Promise.allSettled([a.save(next, revision), b.save({ ...old, baselineLabel: 'other' }, revision)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
    expect([toFiles(next), toFiles({ ...old, baselineLabel: 'other' })]).toContainEqual(disk());
  });

  it('saves on top of what somebody else stored, and keeps what a newer version put there', async () => {
    put(old);
    const [a, b] = [repo(), repo()];
    const { revision } = (await a.load())!;
    await b.load();
    await b.save({ ...old, baselineLabel: 'other' }, revision);
    const at = join(dir, 'project.json');
    writeFileSync(at, JSON.stringify({ ...JSON.parse(disk()['project.json']), later: 'known later' }, null, 2));
    const e = await a.save(next, revision).catch((x) => x) as ConflictError;
    expect(e).toBeInstanceOf(ConflictError);
    expect(leftovers()).toEqual([]);
    // Twice, as the second goes by what is known from the first.
    const theirs = e.stored!.project as Project;
    const once = await a.save({ ...theirs, nextRelease: 'x' }, e.stored!.revision);
    await a.save({ ...theirs, nextRelease: 'y' }, once);
    expect(JSON.parse(disk()['project.json'])).toMatchObject({ baselineLabel: 'other', nextRelease: 'y', later: 'known later' });
  });

  it('is no conflict when somebody else stored the very same', async () => {
    put(old);
    const [a, b] = [repo(), repo()];
    const { revision } = (await a.load())!;
    const theirs = await b.save(next, (await b.load())!.revision);
    expect(await a.save(next, revision)).toBe(theirs);
    expect(leftovers()).toEqual([]);
  });

  it('runs saves in the order they were asked for', async () => {
    put(old);
    const r = repo();
    const { revision } = (await r.load())!;
    const first = r.save(next, revision);
    const second = first.then((rev) => r.save({ ...next, baselineLabel: 'last' }, rev));
    await Promise.all([first, second]);
    expect(JSON.parse(disk()['project.json']).baselineLabel).toBe('last');
  });

  it('will not write over files it cannot read', async () => {
    put(old);
    const r = repo();
    const { revision } = (await r.load())!;
    writeFileSync(join(dir, 'signals.json'), '<<<<<<< HEAD');
    await expect(r.save(next, revision)).rejects.toThrow(/Nothing was written/);
    expect(disk()['signals.json']).toBe('<<<<<<< HEAD');
  });

  it('waits for a lock, and takes over one left by a program that stopped', async () => {
    put(old);
    writeFileSync(join(dir, '.icd-lock'), 'someone');
    const r = repo({ lockWaitMs: 60 });
    const { revision } = (await r.load())!;
    await expect(r.save(next, revision)).rejects.toThrow(/Another program is saving/);
    expect(disk()).toEqual(toFiles(old));
    const past = Date.now() / 1000 - 120;
    utimesSync(join(dir, '.icd-lock'), past, past);
    await r.save(next, revision);
    expect(disk()).toEqual(toFiles(next));
    expect(leftovers()).toEqual([]);
  });

  it('makes the folder when it is not there', async () => {
    const at = join(dir, 'a', 'b');
    await jsonRepository(at).save(old, EMPTY);
    expect(existsSync(join(at, 'signals.json'))).toBe(true);
    mkdirSync(join(dir, 'c'));
  });
});

describe('watch', () => {
  it('reports a good change, keeps quiet about our own, and recovers from a bad one', async () => {
    put(old);
    let poke = () => {};
    const r = repo({ watchFolder: (_: string, on: () => void) => { poke = on; return { dispose() {} }; } });
    const { revision } = (await r.load())!;
    const onChange = vi.fn();
    const onError = vi.fn();
    const w = r.watch(onChange, onError);
    await r.save(next, revision);
    poke();
    await new Promise((d) => setTimeout(d, 80));
    expect(onChange).not.toHaveBeenCalled();
    writeFileSync(join(dir, 'signals.json'), 'null');
    poke();
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onError.mock.calls[0][0].message).toMatch(/signals\.json.*expected .*found null/);
    expect(onChange).not.toHaveBeenCalled();
    put({ ...old, baselineLabel: 'mended' });
    poke();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].project.baselineLabel).toBe('mended');
    w.dispose();
  });
});
