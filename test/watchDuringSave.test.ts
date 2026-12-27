// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stored } from '../src/core/stored/names';
import { ConflictError } from '../src/storage/repository';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/** The editor tells of a change in the folder while a save of our own is about to start, runs, or has just ended. */

/** Called before each file is read. A test makes it wait, to put a save in the middle of a look at the folder. */
const gate = vi.hoisted(() => ({ read: async (_file: string): Promise<void> => {}, reads: 0 }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, readFile: async (file: string, how: 'utf8') => { gate.reads += 1; await gate.read(file); return fs.readFile(file, how); } };
});

const old = stored(sampleProject());
const edit = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

let dir: string;
let poke: () => void;
let seen: Project[];
let errors: Error[];
let fine: number;
let r: ReturnType<typeof jsonRepository>;
let revision: string;
let stop: () => void;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'icd-watch-'));
  writeFolder(dir, toFiles(old));
  [seen, errors, fine] = [[], [], 0];
  r = jsonRepository(dir, { settleMs: 1, watchFolder: (_folder, on) => { poke = on; return { dispose() {} }; } });
  ({ revision } = (await r.load())!);
  const w = r.watch((s) => seen.push(s.project), (e) => errors.push(e), () => { fine += 1; });
  stop = () => w.dispose();
});
afterEach(() => { gate.read = async () => {}; stop(); rmSync(dir, { recursive: true, force: true }); });

/** Holds the look at the folder at the n-th time that it reads this file, does something, and lets it go on. */
function during(file: string, nth: number, work: () => Promise<unknown>): Promise<void> {
  return new Promise((done, failed) => {
    let n = 0;
    gate.read = async (f) => {
      if (!f.endsWith(file) || ++n !== nth) return;
      gate.read = async () => {};
      await work().then(() => done(), failed);
    };
    poke();
  });
}
const other = (p: Project) => writeFolder(dir, toFiles(p));

describe('a look at the folder that began before a save of our own and ends after it', () => {
  // Before the first file is read, half way in the first or the second reading, and when all is read.
  it.each([['.icd-journal.json', 1], ['signals.json', 1], ['signals.json', 3], ['project.json', 2], ['.icd-journal.json', 2]])('takes nothing of ours for a change by others: held at %s, time %i', async (file, nth) => {
    const next = edit(old, 0, 'ours');
    await during(file, nth, async () => { revision = await r.save(next, revision); });
    await vi.waitFor(() => expect(fine).toBeGreaterThan(0));
    expect([seen, errors]).toEqual([[], []]);
    // The next save is based on the last, and goes through.
    await r.save(edit(next, 1, 'ours too'), revision);
    await wait(30);
    expect([seen, errors]).toEqual([[], []]);
  });

  it('finds what somebody else changed right after the save', async () => {
    const next = edit(old, 0, 'ours');
    await during('.icd-journal.json', 2, async () => { revision = await r.save(next, revision); other(edit(next, 1, 'theirs')); });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0].signals.slice(0, 2).map((s) => s.description)).toEqual(['ours', 'theirs']);
    expect(errors).toEqual([]);
  });

  it('finds it when somebody else was first and the save was refused', async () => {
    await during('.icd-journal.json', 2, async () => { other(edit(old, 1, 'theirs')); await expect(r.save(edit(old, 0, 'ours'), revision)).rejects.toThrow(ConflictError); });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0].signals[1].description).toBe('theirs');
  });
});

it('events all through a save lead to one look after it, not to one for each', async () => {
  gate.reads = 0;
  poke();
  await vi.waitFor(() => expect(fine).toBe(1));
  const one = gate.reads;
  // A save that takes long, with events that come in bursts.
  let held = true;
  gate.read = async (f) => { if (f.endsWith('project.json') && held) { held = false; for (let i = 0; i < 20; i++) { poke(); await wait(5); } } };
  revision = await r.save(edit(old, 0, 'ours'), revision);
  gate.reads = 0;
  await vi.waitFor(() => expect(fine).toBeGreaterThan(1));
  await wait(100);
  expect(gate.reads).toBeLessThanOrEqual(2 * one);
  expect([seen, errors]).toEqual([[], []]);
});

it('saves without a pause, while events come all the time, go through one after the other', async () => {
  const events = setInterval(() => poke(), 3);
  try {
    let p = old;
    for (let i = 0; i < 25; i++) { p = edit(p, i % 5, `edit ${i}`); revision = await r.save(p, revision); await wait(i % 4 * 4); }
    expect(readFolder(dir)).toEqual(toFiles(p));
  } finally { clearInterval(events); }
  await wait(100);
  expect([seen, errors]).toEqual([[], []]);
});
