// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/model/types';
import { stored } from '../src/core/stored/names';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import { jsonRepository } from './present';

/**
 * A program was killed while it saved, and three others find its lock. Two of them judge it to be left behind. The slower one
 * must not take away the new lock of the faster one: then two would save at once, and one writes old texts over the
 * confirmed save of the other. It happened on a slow Mac (#388).
 */

const own = vi.hoisted(() => ({ dies: false, before: undefined as ((what: string, file: string, to: string) => Promise<void> | void) | undefined, after: undefined as ((what: string, file: string) => Promise<void> | void) | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    // Makes the file, and then the program is killed before it writes into it.
    writeFile: async (file: string, text: string, how: { flag: string }) => { if (own.dies && basename(file) === '.icd-lock') { await (await fs.open(file, how.flag)).close(); own.dies = false; throw new Error('killed'); } await fs.writeFile(file, text, how); },
    rename: async (a: string, b: string) => { await own.before?.('rename', a, b); await fs.rename(a, b); await own.after?.('rename', a); },
    rm: async (file: string, how: object) => { await own.before?.('rm', file, ''); await fs.rm(file, how); await own.after?.('rm', file); },
  };
});

const START = stored(sampleProject());
/** One number in two files, so that a save that is half there shows. */
const edit = (k: number, words: string) => (p: Project): Project => ({ ...p, signals: p.signals.map((s, i) => (i === k ? { ...s, description: words } : s)), devices: p.devices.map((d, i) => (i === k ? { ...d, title: words } : d)) });
let dir: string;
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), 'icd-two-locks-')); await jsonRepository(dir).save(START, EMPTY); });
afterEach(() => { Object.assign(own, { dies: false, before: undefined, after: undefined }); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** Saves on whatever is stored, as often as it takes. */
async function store(k: number, words: string): Promise<void> {
  const r = jsonRepository(dir, { lockWaitMs: 20_000 });
  let { project, revision } = (await r.load())!;
  for (;;) {
    try { await r.save(edit(k, words)(project), revision); return; } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      ({ project, revision } = e.stored!);
    }
  }
}

it('a lock that was left behind is taken away once, and never the one that came after it', async () => {
  const flags = new Set<string>();
  /** Waits for it, but no longer than a moment: it may never come. */
  const until = async (flag: string) => { for (let i = 0; i < 100 && !flags.has(flag); i++) await new Promise((done) => setTimeout(done, 10)); };
  writeFileSync(join(dir, '.icd-lock'), 'someone');
  utimesSync(join(dir, '.icd-lock'), 1, 1);
  own.before = async (_what, file, to) => {
    if (basename(file) === '.icd-lock' && !flags.has('slow judged')) { flags.add('slow judged'); await until('fast writes'); flags.add('slow goes on'); }
    // The fast one has looked at the file, and is just about to put its text there.
    if (basename(to) === 'signals.json' && !to.includes('committed') && !flags.has('fast writes')) { flags.add('fast writes'); await until('third stored'); }
  };
  own.after = async (_what, file) => { if (basename(file) === '.icd-lock' && flags.has('slow goes on') && !flags.has('slow took it')) { flags.add('slow took it'); await until('third stored'); } };
  const slow = store(0, 'slow');
  await until('slow judged');
  const fast = store(1, 'fast');
  await until('slow took it');
  const third = store(2, 'third').then(() => { flags.add('third stored'); });
  const ended = await Promise.allSettled([slow, fast, third]);
  expect(flags.has('slow judged')).toBe(true);
  const { project: p } = (await jsonRepository(dir).load())!;
  expect([0, 1, 2].map((i) => [p.signals[i].description, p.devices[i].title])).toEqual([['slow', 'slow'], ['fast', 'fast'], ['third', 'third']]);
  expect(ended.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
  expect(readdirSync(dir).filter((n) => n.startsWith('.icd-'))).toEqual([]);
}, 60_000);

it('whoever took a lock away and was killed at it does not keep the others out for good', async () => {
  // Found by a program that is killed as well, three times over.
  const left: string[] = ['.icd-lock'];
  writeFileSync(join(dir, '.icd-lock'), 'someone');
  for (let i = 0; i < 3; i++) {
    for (const name of left) utimesSync(join(dir, name), 1, 1);
    let dead = false;
    own.before = (what, file) => { if (dead || (what === 'rm' && basename(file).startsWith('.icd-lock'))) { dead = true; throw new Error('killed'); } };
    await store(0, 'dead').catch(() => {});
    left.splice(0, left.length, ...readdirSync(dir).filter((n) => n.startsWith('.icd-lock')));
    expect(left.length).toBe(i + 2);
  }
  own.before = undefined;
  for (const name of left) utimesSync(join(dir, name), 1, 1);
  await store(1, 'alive');
  expect((await jsonRepository(dir).load())!.project.signals[1].description).toBe('alive');
  expect(readdirSync(dir).filter((n) => n === '.icd-lock')).toEqual([]);
}, 60_000);

it('a program killed before it wrote into its lock keeps the others out for half a minute, and a second one for as long again', async () => {
  const lock = join(dir, '.icd-lock');
  const { project, revision } = (await jsonRepository(dir).load())!;
  const save = () => jsonRepository(dir, { lockWaitMs: 50 }).save(edit(0, 'saved')(project), revision);
  const aged = (ms: number) => utimesSync(lock, new Date(Date.now() - ms), new Date(Date.now() - ms));
  for (let i = 0; i < 2; i++) {
    // Whoever finds the one before it too old takes it away, and is killed at the same step.
    own.dies = true;
    await expect(save()).rejects.toThrow('killed');
    expect(readFileSync(lock, 'utf8')).toBe('');
    aged(20_000);
    await expect(save()).rejects.toThrow('Another program is saving to this folder');
    aged(31_000);
  }
  await save();
  expect((await jsonRepository(dir).load())!.project.signals[0].description).toBe('saved');
}, 60_000);
