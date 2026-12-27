// @vitest-environment node
import { readdirSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { type FileSet } from '../src/storage/jsonFiles';
import { committedPlaces, LAYOUT, layoutOf, type FolderPlace, type Layout, type Place } from '../src/storage/layout';
import { designOf } from '../src/core/stored/migrate';
import { named, stored } from '../src/core/stored/names';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/core/model/types';
import { format2, format3, readFolder, writeFolder } from './folder';
import { jsonRepository, toFiles } from './present';
import { addBinding, changeBinding, removeBinding, removeConfiguration } from '../src/core/bindings/edit';
import { lru, made, seeded, withIntegration } from './integrationFixture';

/**
 * Stops the program at every single step that changes something on the disk,
 * as if it had been killed: that step is done by half or not at all, and
 * nothing after it is done, not even tidying up.
 *
 * Every test has a folder of its own, and what is killed goes by the folder. So
 * one that runs out of time, and goes on in the background, disturbs no other.
 */
interface Killer { left: number; steps: number; dead: boolean }
const killers = vi.hoisted(() => new Map<string, Killer>());
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const step = async <T,>(path: string, work: () => Promise<T>, half?: () => Promise<unknown>): Promise<T> => {
    const killer = [...killers].find(([folder]) => path === folder || path.startsWith(folder + sep))?.[1];
    // Of a test that is over.
    if (!killer) throw new Error('killed');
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
    open: (file: string, flags: string) => step(file, async () => {
      const h = await fs.open(file, flags);
      return { writeFile: (text: string) => step(file, () => h.writeFile(text), () => h.writeFile(text.slice(0, text.length / 2))), // Takes most of the time, and only matters when the power goes.
        sync: async () => {}, close: () => h.close() };
    }),
    writeFile: (file: string, text: string, options: object) => step(file, () => fs.writeFile(file, text, options)),
    rename: (a: string, b: string) => step(a, () => fs.rename(a, b)),
    link: (a: string, b: string) => step(a, () => fs.link(a, b)),
    rm: (file: string, options: object) => step(file, () => fs.rm(file, options)),
    mkdir: (file: string, options: object) => step(file, () => fs.mkdir(file, options)),
    rmdir: (file: string) => step(file, () => fs.rmdir(file)),
  };
});
/** Files are slower on Windows, by three to four times. Every third step is enough there: which step it is does not depend on the system. */
const WINDOWS = process.platform === 'win32';
/** Only against a test that hangs. No test here needs more than a few seconds, or a small part of this on a busy computer. */
vi.setConfig({ testTimeout: 180_000 });

/** A folder for the test that asks for it, and what can be done with it. */
function place() {
  // By its real name, as files that are replaced are written there: the folder for temporary files can be a link, or on
  // Windows a short name such as RUNNER~1, which only `native` turns into the long one that the product gets.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'icd-killed-')));
  const killer: Killer = { left: Infinity, steps: 0, dead: false };
  killers.set(dir, killer);
  onTestFinished(() => { killers.delete(dir); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  return {
    dir, killer,
    alive: (steps = Infinity) => { killer.left = steps; killer.steps = 0; killer.dead = false; },
    /** The lock of a program that is gone is taken over after a while, and so is what it made to take one away. This is after that while. */
    later: () => { for (const n of readdirSync(dir)) if (n.startsWith('.icd-lock')) utimesSync(join(dir, n), 1, 1); },
    data: () => sorted(Object.fromEntries(Object.entries(readFolder(dir)).filter(([n]) => !/(^|\/)\./.test(n)))),
  };
}
const sorted = (files: FileSet) => Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));

const clean = (): Project => { const p = sampleProject(); return stored({ ...p, committed: designOf(stored(p)), commitDraft: '' }); };
const old = clean();
const edited = { ...old, signals: old.signals.map((s, i) => (i === 1 ? { ...s, description: 'edited' } : s)) };
const next = stored(commitChanges(named(edited), pendingChanges(named(edited)).map(changeId), { author: 'A', message: 'm', date: '2026-02-01T08:00:00.000Z' }));

/** With targets, bindings and a configuration; and then with one LRU's bindings gone, others changed and a new file. */
const bound = withIntegration(old);
const rebound = ((): Project => {
  const hil = bound.targets!.find((t) => t.key === 'hil')!.id;
  let p = bound;
  for (const b of bound.signalBindings!.filter((x) => x.device === lru(bound, 1))) p = made(removeBinding(p, b.id)).project;
  p = made(changeBinding(p, p.signalBindings![0].id, { note: 'changed' })).project;
  p = made(addBinding(p, { target: hil, device: lru(p, 2), signalId: p.signals[2].id, path: 'NEW' }, seeded(4321))).project;
  return { ...made(removeConfiguration(p, p.configurations![0].id)).project, nextRelease: 'edited' };
})();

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
const later7: Place[] = own.map((p) => ('file' in p && ['signals.json', 'buses.json'].includes(p.file) ? each(p.file.slice(0, -5)) : p));
const NEXT_FORM: Layout = { format: 7, places: [...later7, ...committedPlaces(later7)] };

interface Case { before: FileSet; layout?: Layout; from?: Project; to?: Project }
const cases: Record<string, Case> = {
  'a save with a commit': { before: toFiles(old) },
  'the conversion from format 2': { before: format2(old) },
  'the conversion from format 3': { before: format3(old) },
  'the conversion from format 4': { before: toFiles(old, layoutOf(4)) },
  'the conversion from format 4 with integration data': { before: toFiles(bound, layoutOf(4)), from: bound, to: rebound },
  'the first save': { before: {} },
  // Integration data beside an edit of the design: files are made, changed and removed, folders with them.
  'a save of integration data': { before: toFiles(bound), from: bound, to: rebound },
  'the first integration data': { before: toFiles(old), from: old, to: bound },
  'the conversion from 2 to a later form': { before: format2(old), layout: NEXT_FORM },
  'the conversion from 5 to a later form': { before: toFiles(old), layout: NEXT_FORM },
};

/** Parts of a test that take turns with the steps, so that none of them takes long. */
const PARTS = [0, 1, 2, 3];

describe.each(Object.entries(cases))('%s', (_name, { before: given, layout, from = old, to = next }) => {
  const before = sorted(given);

  /** A folder with the state before, after a save that was not stopped has shown what comes of it. */
  async function ready() {
    const at = place();
    const { dir, killer, alive, later, data } = at;
    const repo = () => jsonRepository(dir, { settleMs: 1, lockWaitMs: 200, ...(layout ? { layout } : {}) });
    const save = async () => {
      const r = repo();
      const got = await r.load();
      await r.save(to, got?.revision ?? 'empty');
    };
    const start = () => writeFolder(dir, before);
    start();
    await save();
    const steps = killer.steps;
    const after = data();

    /** Reads the folder like a program started afterwards. The state has to be whole before or after, to the letter. */
    const check = async () => {
      alive();
      later();
      const got = await repo().load();
      expect(got?.warning).toBeUndefined();
      const now = data();
      const which = [before, after].find((x) => JSON.stringify(x) === JSON.stringify(now));
      expect(which, `neither: ${Object.keys(now).join()}`).toBeDefined();
      expect(got?.project).toEqual(which === after ? to : Object.keys(before).length ? from : undefined);
      expect(existsSync(join(dir, '.icd-journal.json'))).toBe(false);
      return which === after;
    };
    return { ...at, repo, save, start, steps, after, check };
  }

  it.each(PARTS)('leaves the old state or the new one, wherever it stops, and the next save works (part %i)', async (part) => {
    const { dir, killer, alive, save, start, steps, after, check, data } = await ready();
    const ends: boolean[] = [];
    // Every step of what is really done today; every third of the form that is only tried out here.
    const every = layout || WINDOWS ? 3 : 1;
    for (let n = part * every; n < steps; n += PARTS.length * every) {
      start();
      alive(n);
      await save().catch(() => {});
      expect(killer.dead).toBe(true);
      // Once the journal is there it is always the new one, and never before.
      const written = existsSync(join(dir, '.icd-journal.json')) || JSON.stringify(data()) === JSON.stringify(after);
      ends.push(await check());
      expect(ends.at(-1), `step ${n}`).toBe(written);
      if (ends.length % 8 === 1) { await save(); expect(data()).toEqual(after); }
    }
    // Both happen.
    expect(ends.at(-1)).toBe(true);
    if (!part) expect(ends[0]).toBe(false);
  });

  // Early, half way and late in the save.
  describe.each([['early', (steps: number) => Math.floor(steps / 4)], ['half way', (steps: number) => Math.floor(steps / 2)], ['late', (steps: number) => steps - 4]] as const)('stopped %s', (_when, stop) => {
    it.each(PARTS)('leaves one of the two when the recovery is stopped as well, at every step of it (part %i)', async (part) => {
      const { killer, alive, later, repo, save, start, steps, check } = await ready();
      const reach = async () => { start(); alive(stop(steps)); await save().catch(() => {}); later(); };
      const recover = async (m: number) => { alive(m); await repo().load().catch(() => {}); return killer.steps; };
      await reach();
      const all = await recover(Infinity);
      const every = all > 90 ? 7 : 1;
      for (let m = part * every; m < all; m += PARTS.length * every) { await reach(); await recover(m); await check(); }
    });
  });

  it('goes back to the old state when one file cannot be written, also when it is stopped on the way back', async () => {
    const { dir, killer, alive, start, check, data } = await ready();
    const { replaceFile } = await import('../src/storage/jsonRepository');
    const failing = () => {
      let writes = 0;
      // The last new file cannot be written, as on a full disk.
      return jsonRepository(dir, { settleMs: 1, lockWaitMs: 200, ...(layout ? { layout } : {}), replace: async (file, text) => { if (file.endsWith('signals.json') && text.includes('edited') || (++writes === (to === next ? 12 : 3))) throw new Error('disk full'); await replaceFile(file, text); } });
    };
    const attempt = async () => { const r = failing(); const got = await r.load(); return r.save(to, got?.revision ?? 'empty').then(() => '', (e: Error) => e.message); };
    start();
    alive();
    const said = await attempt();
    expect(said).toMatch(/disk full.*The stored files are as they were/);
    expect(data()).toEqual(before);
    const all = killer.steps;
    for (let n = 0; n < all; n += all > 90 ? 7 : 1) { start(); alive(n); await attempt(); await check(); }
  });

  it('keeps what is not its own in those folders', async () => {
    const { dir, save, start } = await ready();
    start();
    mkdirSync(join(dir, 'committed'), { recursive: true });
    writeFileSync(join(dir, 'committed', 'notes.txt'), 'mine');
    await save();
    expect(readFolder(dir)['committed/notes.txt']).toBe('mine');
  });
});

describe('a form with a folder of records', () => {
  const ready = () => { const at = place(); return { ...at, repo: () => jsonRepository(at.dir, { settleMs: 1, layout: NEXT_FORM }) }; };
  it('keeps the order, writes only the record that changed, removes one that went, and tells every change apart', async () => {
    const { dir, repo, data } = ready();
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
    const { dir, repo, data } = ready();
    await repo().save(old, 'empty');
    const name = `committed/signals/${old.signals[2].id}.json`;
    writeFolder(dir, { ...data(), [name]: JSON.stringify({ place: 2, record: { ...old.signals[2], rateHz: 'fast' } }) });
    await expect(repo().load()).rejects.toThrow(`${name} at record.rateHz`);
    await expect(jsonRepository(dir).load()).rejects.toThrow(/format 7.*up to 6/);
  });
});
