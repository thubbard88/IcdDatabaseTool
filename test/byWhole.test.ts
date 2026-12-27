// @vitest-environment node
import { expect, it } from 'vitest';
import type { Project } from '../src/core/model/types';
import { inMemory } from '../src/storage/inMemory';
import { changeByWhole, changeIn } from '../src/storage/byWhole';
import { checked } from '../src/storage/checked';
import { ConflictError, type ProjectRepository, type Stored } from '../src/storage/repository';
import type { StoredProject } from '../src/core/stored/storedProject';
import { kept } from '../src/core/stored/records';
import { stored } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';
import { played } from './playedStorage';

/** `change` made of whole saves, and that no layer on the way to storage drops a `change` that is there. The rules for all storage are in repositoryContract.ts. */

const START = stored(sampleProject());
const text = (p: Project, i: number, description: string): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });

it('does not read before it writes, and does the work once when nobody was quicker', async () => {
  const place = played(START);
  let reads = 0;
  place.reading = () => { reads += 1; };
  let done = 0;
  const { stored: made, over } = await changeByWhole(place.open(), ({ project }) => { done += 1; return text(project, 0, 'mine'); }, { base: 'v0', known: START });
  expect([reads, done, over, made.revision]).toEqual([0, 1, false, 'v1']);
});

it('starts over for each one who was quicker, and gives up after five times', async () => {
  const place = played(START);
  let quicker = 3;
  place.before = () => { if (quicker-- > 0) place.put(text(place.stored()!.project, 1, `theirs ${quicker}`)); };
  const { stored: made, over } = await changeByWhole(place.open(), ({ project }) => text(project, 0, 'mine'), { base: 'v0', known: START });
  expect([over, made.project.signals[0].description, made.project.signals[1].description]).toEqual([true, 'mine', 'theirs 0']);

  place.before = () => place.put(text(place.stored()!.project, 1, `more ${place.saves}`));
  const saves = place.saves;
  await expect(changeByWhole(place.open(), ({ project }) => text(project, 0, 'again'), { base: made.revision, known: made.project })).rejects.toBeInstanceOf(ConflictError);
  expect(place.saves - saves).toBe(5);
});

it('makes nothing where nothing is stored any more', async () => {
  const place = played(START);
  const r = place.open();
  place.put(undefined);
  await expect(changeByWhole(r, ({ project }) => project, { base: 'v0', known: START })).rejects.toMatchObject({ stored: undefined });
  expect(place.stored()).toBeUndefined();
});

it('gives what a server made of it', async () => {
  const other = { project: text(START, 0, 'by the server'), revision: 'v9' };
  const r: ProjectRepository = { load: async () => undefined, save: async (_p, _b, _u, _r, made) => { made?.(other as Stored); return 'v9'; } };
  expect(await changeByWhole(r, () => START, { base: 'v0', known: START })).toEqual({ stored: other, over: false, made: true });
});

it('uses the way of the storage itself, through the checks and the form in memory', async () => {
  const theirs = text(START, 1, 'theirs');
  const seen: boolean[] = [];
  const backend: ProjectRepository<StoredProject> = {
    load: async () => ({ project: kept(START), revision: 'v0' }),
    save: async () => { throw new Error('Not this way.'); },
    change: async (work, { base }) => { const own = base === 'v1'; seen.push(own); return { stored: { project: work({ project: kept(theirs), revision: 'v1' }, own), revision: 'v2' }, over: !own, made: false }; },
  };
  const r = inMemory(checked(backend));
  await r.load();
  const got = await changeIn(r, ({ project }) => text(project, 0, 'mine'), { base: 'v0', known: START });
  expect([got.over, got.stored.project.signals[0].description, got.stored.project.signals[1].description]).toEqual([true, 'mine', 'theirs']);
  await expect(changeIn(r, () => ({ ...START, signals: 1 }) as unknown as Project, { base: 'v0', known: START })).rejects.toThrow(/signals/);
  // What the caller has already stays the same object.
  await changeIn(r, (now, known) => { expect([known, now.project === START]).toEqual([true, true]); return START; }, { base: 'v1', known: START });
  expect(seen).toEqual([false, false, true]);
});
