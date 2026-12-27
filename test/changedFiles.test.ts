// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { INTEGRATION_KEYS } from '../src/core/bindings/data';
import { canonical } from '../src/core/sha256';
import type { StoredProject } from '../src/core/stored/storedProject';
import { changedFiles, extrasAfter, isSettled, readChanged } from '../src/storage/changedFiles';
import { extrasOf, fromFiles, ontoStored, toFiles, type Extras, type FileSet } from '../src/storage/jsonFiles';
import { LAYOUT } from '../src/storage/layout';
import { dice } from './instances/fixtures';
import { byHand, edited, starts } from './randomFolder';

/**
 * The files that a save by changes writes, against a whole save of the same project on the same files, to the letter. And
 * what is read of a few changed files, against reading all of them. Issue #388, package 4.
 */

/** ICD_SAVES=2000 plays more of them. */
const SEEDS = Number(process.env.ICD_SAVES) || 40;
const STEPS = 8;

const wholeSave = (p: StoredProject, files: FileSet, extras: Extras = extrasOf(files)): FileSet => ontoStored(toFiles(p, LAYOUT, files), files, {}, LAYOUT, extras);
const sorted = (files: object) => Object.fromEntries(Object.entries(files).filter(([, v]) => typeof v !== 'object' || Object.keys(v as object).length).sort(([a], [b]) => (a < b ? -1 : 1)));
const put = (files: FileSet, changes: ReadonlyMap<string, string | null>): FileSet => { const next = { ...files }; for (const [n, text] of changes) if (text === null) delete next[n]; else next[n] = text; return next; };
const differing = (a: FileSet, b: FileSet) => new Set(Object.keys({ ...a, ...b }).filter((n) => a[n] !== b[n]));
/**
 * What two projects say. A list with nothing in it is stored as none. A released revision is not written again for a new
 * place among the others, so of those the order in memory can be another one than in the files, as after any save. Integration data
 * is read by ID. A mark on a message whose newest revision is released has no place in a file.
 */
const released = (p: StoredProject, mark: string) => [...p.definitions, ...p.interfaces].some((x) => mark.endsWith(`s/${x.id}`) && x.revisions.at(-1)?.state === 'released');
const said = (p: StoredProject) => canonical({
  ...Object.fromEntries(Object.entries(p).filter(([, v]) => !Array.isArray(v) || v.length)),
  lastChanged: Object.fromEntries(Object.entries(p.lastChanged ?? {}).filter(([k]) => !released(p, k))),
  ...Object.fromEntries((['definitions', 'interfaces', ...INTEGRATION_KEYS] as const).filter((k) => p[k]?.length).map((k) => [k, [...p[k] as { id: string }[]].sort((a, b) => (a.id < b.id ? -1 : 1))])),
});
const readable = (files: FileSet) => { try { return fromFiles(files); } catch { return undefined; } };

describe.each(starts)('from %s', (_name, make) => {
  it('a save by changes leaves what a whole save leaves, whoever wrote in between', () => {
    const kinds = new Map<string, number>();
    const count = { saves: 0, quick: 0, others: 0, read: 0, unsettled: 0, damaged: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(seed * 104729);
      let p = make(r);
      let files = wholeSave(p, {}, {});
      let extras = extrasOf(files);
      expect(isSettled(p, files, extras, LAYOUT), `seed ${seed}: the first save`).toBe(true);
      for (let n = 1; n <= STEPS; n++) {
        const at = `seed ${seed}, step ${n}`;
        if (r.chance(0.4)) {
          // Somebody else, with this program or without.
          const theirs = r.chance(0.6) ? edited(p, r, 500 + n) : undefined;
          const now = theirs ? wholeSave(theirs, files) : byHand(files, r);
          const all = readable(now);
          const changed = differing(files, now);
          if (theirs && (!all || !changed.size)) continue;
          count.others += 1;
          const got = readChanged(p, now, changed, extras, LAYOUT);
          if (!all) { count.damaged += 1; expect(got, `${at}: damaged`).toBeUndefined(); continue; }
          if (got) {
            count.read += 1;
            expect(said(got.project) === said(all), `${at}: ${[...changed].join()}`).toBe(true);
            expect(sorted(got.extras), at).toEqual(sorted(extrasOf(now)));
          }
          [p, files, extras] = [got?.project ?? all, now, got?.extras ?? extrasOf(now)];
          const settled = isSettled(p, files, extras, LAYOUT);
          if (got) expect(settled, `${at}: settled`).toBe(true);
          if (!settled) {
            // As the program does: the first save on it is a whole one.
            count.unsettled += 1;
            files = wholeSave(p, files, extras);
            extras = extrasOf(files);
          }
        }
        const next = edited(p, r, n, kinds)!;
        const target = wholeSave(next, files, extras);
        // Such as two releases with one label, which only damaged data has.
        if (!readable(target)) continue;
        count.saves += 1;
        const changes = changedFiles({ was: p, now: next, files, extras, layout: LAYOUT });
        if (changes) {
          count.quick += 1;
          expect(sorted(put(files, changes)), at).toEqual(sorted(target));
          for (const [name, text] of changes) expect(files[name] ?? null, `${at}: ${name}`).not.toBe(text);
        }
        const names = differing(files, target);
        const after = extrasAfter(extras, target, names, LAYOUT);
        expect(sorted(after), at).toEqual(sorted(extrasOf(target)));
        [p, files, extras] = [next, target, after];
        if (r.chance(0.2) && ![...names].some((x) => x.startsWith('removed/'))) expect(isSettled(p, files, extras, LAYOUT), `${at}: settled after it`).toBe(true);
      }
    }
    if (process.env.ICD_SAVES) console.log(JSON.stringify(count), [...kinds].map(([k, n]) => `${k} ${n}`).join(', '));
    // It says nothing when the quick way is seldom taken.
    expect(count.quick / count.saves, JSON.stringify(count)).toBeGreaterThan(0.9);
    expect(count.read, JSON.stringify(count)).toBeGreaterThan(SEEDS / 4);
    expect(count.damaged, JSON.stringify(count)).toBeGreaterThan(0);
    expect(kinds.size).toBeGreaterThan(20);
  });
});
