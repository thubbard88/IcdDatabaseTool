// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type FileSet } from '../src/storage/jsonFiles';
import { committedPlaces, LAYOUT, type FolderPlace, type Layout, type Place } from '../src/storage/layout';
import { designOf } from '../src/storage/migrate';
import { named, stored } from '../src/storage/names';
import { commitChanges, pendingChanges } from '../src/webview/lib/changes';
import { changeId } from '../src/webview/lib/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { format2, format3, readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';

/**
 * Stops the program at every single step that changes something on the disk,
 * as if it had been killed: that step is done by half or not at all, and
 * nothing after it is done, not even tidying up.
 */
const killer = vi.hoisted(() => ({ left: Infinity, steps: 0, dead: false }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const step = async <T,>(work: () => Promise<T>, half?: () => Promise<unknown>): Promise<T> => {
    if (!killer.dead) {
      killer.steps += 1;
      if (killer.left-- > 0) return work();
      killer.dead = true;
      await half?.();
    }
    throw new Error('killed');
  };
  return {
    ...fs,
    open: (file: string, flags: string) => step(async () => {
      const h = await fs.open(file, flags);
      return { writeFile: (text: string) => step(() => h.writeFile(text), () => h.writeFile(text.slice(0, text.length / 2))), // Takes most of the time, and only matters when the power goes.
        sync: async () => {}, close: () => h.close() };
    }),
    writeFile: (file: string, text: string, options: object) => step(() => fs.writeFile(file, text, options)),
    rename: (a: string, b: string) => step(() => fs.rename(a, b)),
    link: (a: string, b: string) => step(() => fs.link(a, b)),
    rm: (file: string, options: object) => step(() => fs.rm(file, options)),
    mkdir: (file: string, options: object) => step(() => fs.mkdir(file, options)),
    rmdir: (file: string) => step(() => fs.rmdir(file)),
  };
});
const alive = (steps = Infinity) => { killer.left = steps; killer.steps = 0; killer.dead = false; };

let dir: string;
/** Files are slower on Windows, by three to four times. Every third step is enough there: which step it is does not depend on the system. */
const WINDOWS = process.platform === 'win32';
/** Only against a test that hangs. A busy computer takes more than a minute. */
const LONG = 180_000;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'icd-killed-')); });
afterEach(() => { alive(); rmSync(dir, { recursive: true, force: true }); });

/** The lock of a program that is gone is taken over after a while. This is after that while. */
const later = () => { if (existsSync(join(dir, '.icd-lock'))) utimesSync(join(dir, '.icd-lock'), 1, 1); };
const sorted = (files: FileSet) => Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
const data = () => sorted(Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !/(^|\/)\./.test(n))));

const clean = (): Project => { const p = sampleProject(); return stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }); };
const old = clean();
const edited = { ...old, signals: old.signals.map((s, i) => (i === 1 ? { ...s, description: 'edited' } : s)) };
const next = stored(commitChanges(named(edited), pendingChanges(named(edited)).map(changeId), { author: 'A', message: 'm', date: '2026-02-01T08:00:00.000Z' }));

/** A folder with a file for each bus and each signal, as a later form may have: also in the committed design, and with a place, as a folder has no order. */
const each = (key: string): FolderPlace => ({
  folder: key, key, needs: [], owns: (name) => /^[A-Z0-9-]+\.json$/.test(name),
  write: (records) => ({ files: Object.fromEntries((records as { uid?: string; id: string }[]).map((r, place) => [`${r.uid ?? r.id}.json`, JSON.stringify({ place, record: r }, null, 2) + '\n'])) }),
  read(held) {
    const all = held.map((h) => ({ name: h.name, ...(h.value as { place: number; record: unknown }) })).sort((a, b) => a.place - b.place);
    return { records: all.map((x) => x.record), places: all.map((x) => `${x.name} at record`), warnings: [] };
  },
});
const own = LAYOUT.places.filter((p) => !p.committed);
const later5: Place[] = own.map((p) => ('file' in p && ['signals.json', 'buses.json'].includes(p.file) ? each(p.file.slice(0, -5)) : p));
const NEXT_FORM: Layout = { format: 5, places: [...later5, ...committedPlaces(later5)] };

interface Case { before: FileSet; layout?: Layout }
const cases: Record<string, Case> = {
  'a save with a commit': { before: toFiles(old) },
  'the conversion from format 2': { before: format2(old) },
  'the conversion from format 3': { before: format3(old) },
  'the first save': { before: {} },
  'the conversion from 2 to a later form': { before: format2(old), layout: NEXT_FORM },
  'the conversion from 4 to a later form': { before: toFiles(old), layout: NEXT_FORM },
};

describe.each(Object.entries(cases))('%s', (_name, { before: given, layout }) => {
  const before = sorted(given);
  const repo = () => jsonRepository(dir, { settleMs: 1, lockWaitMs: 200, ...(layout ? { layout } : {}) });
  const save = async () => {
    const r = repo();
    const got = await r.load();
    await r.save(next, got?.revision ?? 'empty');
  };
  const start = () => writeFolder(dir, before);
  let after: FileSet;
  let steps: number;

  /** Reads the folder like a program started afterwards. The state has to be whole before or after, to the letter. */
  const check = async () => {
    alive();
    later();
    const got = await repo().load();
    expect(got?.warning).toBeUndefined();
    const now = data();
    const which = [before, after].find((x) => JSON.stringify(x) === JSON.stringify(now));
    expect(which, `neither: ${Object.keys(now).join()}`).toBeDefined();
    expect(got?.project).toEqual(which === after ? next : Object.keys(before).length ? old : undefined);
    expect(existsSync(join(dir, '.icd-journal.json'))).toBe(false);
    return which === after;
  };

  beforeEach(async () => {
    start();
    alive();
    await save();
    steps = killer.steps;
    after = data();
  });

  it('leaves the old state or the new one, wherever it stops, and the next save works', async () => {
    const ends: boolean[] = [];
    // Every step of what is really done today; every third of the form that is only tried out here.
    for (let n = 0; n < steps; n += layout || WINDOWS ? 3 : 1) {
      start();
      alive(n);
      await save().catch(() => {});
      expect(killer.dead).toBe(true);
      ends.push(await check());
      if (n % 27 === 0) { await save(); expect(data()).toEqual(after); }
    }
    // Both happen, and once the journal is there it is always the new one.
    expect([ends[0], ends.at(-1)]).toEqual([false, true]);
    expect(ends.lastIndexOf(false)).toBeLessThan(ends.indexOf(true));
  }, LONG);

  it('leaves one of the two when the recovery is stopped as well, at every step of it', async () => {
    const reach = async (n: number) => { start(); alive(n); await save().catch(() => {}); later(); };
    const recover = async (m: number) => { alive(m); await repo().load().catch(() => {}); return killer.steps; };
    // Early, half way and late in the save.
    for (const n of [Math.floor(steps / 4), Math.floor(steps / 2), steps - 4]) {
      await reach(n);
      const all = await recover(Infinity);
      for (let m = 0; m < all; m += all > 90 ? 7 : 1) { await reach(n); await recover(m); await check(); }
    }
  }, LONG);

  it('goes back to the old state when one file cannot be written, also when it is stopped on the way back', async () => {
    const { replaceFile } = await import('../src/storage/jsonRepository');
    const failing = () => {
      let writes = 0;
      // The last new file cannot be written, as on a full disk.
      return jsonRepository(dir, { settleMs: 1, lockWaitMs: 200, ...(layout ? { layout } : {}), replace: async (file, text) => { if (file.endsWith('signals.json') && text.includes('edited') || (++writes === 12)) throw new Error('disk full'); await replaceFile(file, text); } });
    };
    const attempt = async () => { const r = failing(); const got = await r.load(); return r.save(next, got?.revision ?? 'empty').then(() => '', (e: Error) => e.message); };
    start();
    alive();
    const said = await attempt();
    expect(said).toMatch(/disk full.*The stored files are as they were/);
    expect(data()).toEqual(before);
    const all = killer.steps;
    for (let n = 0; n < all; n += all > 90 ? 7 : 1) { start(); alive(n); await attempt(); await check(); }
  }, LONG);

  it('keeps what is not its own in those folders', async () => {
    start();
    alive();
    mkdirSync(join(dir, 'committed'), { recursive: true });
    writeFileSync(join(dir, 'committed', 'notes.txt'), 'mine');
    await save();
    expect(readFolder(dir)['committed/notes.txt']).toBe('mine');
  });
});

describe('a form with a folder of records', () => {
  const repo = () => jsonRepository(dir, { settleMs: 1, layout: NEXT_FORM });
  it('keeps the order, writes only the record that changed, removes one that went, and tells every change apart', async () => {
    const r = repo();
    const a = await r.save(old, 'empty');
    const one = data();
    expect(Object.keys(one).filter((n) => n.startsWith('committed/signals/'))).toHaveLength(old.signals.length);
    const b = await r.save(edited, a);
    expect(b).not.toBe(a);
    const two = data();
    expect(Object.keys(two).filter((n) => one[n] !== two[n])).toEqual([`signals/${old.signals[1].id}.json`]);
    const last = old.signals.at(-1)!.id;
    await r.save({ ...old, signals: old.signals.slice(0, -1) }, b);
    expect(existsSync(join(dir, 'signals', `${last}.json`))).toBe(false);
    expect(existsSync(join(dir, 'committed/signals', `${last}.json`))).toBe(true);
    expect((await repo().load())!.project).toEqual({ ...old, signals: old.signals.slice(0, -1) });
  });
  it('names the file and the field, and is refused by the version before', async () => {
    await repo().save(old, 'empty');
    const name = `committed/signals/${old.signals[2].id}.json`;
    writeFolder(dir, { ...data(), [name]: JSON.stringify({ place: 2, record: { ...old.signals[2], rateHz: 'fast' } }) });
    await expect(repo().load()).rejects.toThrow(`${name} at record.rateHz`);
    await expect(jsonRepository(dir).load()).rejects.toThrow(/format 5.*up to 4/);
  });
});
