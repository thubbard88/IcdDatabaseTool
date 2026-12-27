// @vitest-environment node
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { approvalStates, approve } from '../src/core/approvals';
import { candidateOf, release } from '../src/core/baselines';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { mergeProjects } from '../src/core/commits';
import { changeId, conflictId } from '../src/core/diff';
import type { Project } from '../src/core/model/types';
import { named, stored } from '../src/core/stored/names';
import { setUpTables } from '../src/storage/postgresRepository';
import { ConflictError, EMPTY } from '../src/storage/repository';
import { checked } from './present';
import { embedded, postgresStorage, type Server } from './postgresServer';
import { releasable } from './releaseFixture';
import { jsonStorage, type AsyncStorage } from './storages';

/**
 * A commit, a release or an approval at the same moment as a save of somebody else: one of the two is stored, as its own
 * program had it, so nothing is committed, released or approved that its author did not see. A folder and PostgreSQL. A
 * governed project is in governed/againstSave.test.ts. Issue #388.
 */

const NOW = '2026-05-06T07:08:09Z';
const describeSignal = (p: Project, description: string, i = 1): Project => ({ ...p, signals: p.signals.map((s, k) => (k === i ? { ...s, description } : s)) });
const commit = (p: Project, who = 'Ann') => commitChanges(p, pendingChanges(p).map(changeId), { author: who, message: `${who} did it`, date: NOW });
const done = <T extends { project: Project; error?: string }>(x: T) => { expect(x.error).toBeUndefined(); return x.project; };
const approveIt = (p: Project) => done(approve(p, candidateOf(p), p.approvals[0], 'Rita', NOW));
const releaseIt = (p: Project, label: string, who = 'Ann') => done(release(p, candidateOf(p), label, who, NOW));
/** With an edit that is not committed, so that there is something to commit. */
const PENDING = describeSignal(releasable(), 'pending', 0);

/** What one does, what the other does at the same moment, and on which project both begin. */
const PAIRS: [string, Project, (p: Project) => Project, (p: Project) => Project][] = [
  ['a commit against a save', PENDING, (p) => commit(p), (p) => describeSignal(p, 'theirs')],
  ['a commit against a commit', PENDING, (p) => commit(p), (p) => commit(describeSignal(p, 'theirs'), 'Ben')],
  ['an approval against a save', releasable(), approveIt, (p) => describeSignal(p, 'theirs')],
  ['an approval against a commit', releasable(), approveIt, (p) => commit(describeSignal(p, 'theirs'), 'Ben')],
  ['a release against a save', releasable(), (p) => releaseIt(p, '9.1'), (p) => describeSignal(p, 'theirs')],
  ['a release against a commit', releasable(), (p) => releaseIt(p, '9.1'), (p) => commit(describeSignal(p, 'theirs'), 'Ben')],
  ['two releases with one label', releasable(), (p) => releaseIt(p, '9.1'), (p) => releaseIt(p, '9.1', 'Ben')],
  ['two releases with two labels', releasable(), (p) => releaseIt(p, '9.1'), (p) => releaseIt(p, '9.2', 'Ben')],
];

let server: Server;
beforeAll(async () => {
  server = await embedded();
  const c = await server.connect();
  await setUpTables(c);
  c.close();
}, 60_000);
afterAll(() => server?.stop());

describe.each([['a folder', () => jsonStorage() as AsyncStorage], ['PostgreSQL, the embedded engine', () => postgresStorage(server)]] as const)('in %s', (_name, make) => {
  let at: AsyncStorage;
  beforeEach(() => { at = make(); });
  afterEach(() => at.dispose());

  it.each(PAIRS)('%s: one is stored whole, and nothing of the other', async (_what, start, one, two) => {
    const revision = await checked(at.open()).save(stored(start), EMPTY);
    const begun = named((await checked(at.open()).load())!.project);
    const made = [one(begun), two(begun)];
    // Both ways round: the one that is asked first is usually the one that gets through.
    let base = revision;
    for (const order of [[0, 1], [1, 0]]) {
      const openings = order.map(() => checked(at.open()));
      await Promise.all(openings.map((r) => r.load()));
      const results = await Promise.allSettled(order.map((i, n) => openings[n].save(stored(made[i]), base)));
      const through = results.findIndex((r) => r.status === 'fulfilled');
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = (results[1 - through] as PromiseRejectedResult).reason as ConflictError;
      expect(refused).toBeInstanceOf(ConflictError);
      const now = (await checked(at.open()).load())!;
      const winner = named(stored(made[order[through]]));
      expect(named(now.project)).toEqual(winner);
      expect(named(refused.stored!.project as Project)).toEqual(winner);
      expect(refused.stored!.revision).toBe(now.revision);
      // Back to where both began, by hand, for the other way round.
      await at.put(stored(begun));
      base = (await checked(at.open()).load())!.revision;
    }
  });
});

describe('what the refused one gets when it is put together with what is stored', () => {
  const base = named(stored(releasable()));
  const ways = <T,>(a: T, b: T) => [[a, b], [b, a]] as const;

  it('an approval does not count for a commit that it did not see', () => {
    const [approved, committed] = [approveIt(base), commit(describeSignal(base, 'theirs'), 'Ben')];
    for (const [mine, theirs] of ways(approved, committed)) {
      const { merged, conflicts } = mergeProjects(base, mine, theirs);
      expect(conflicts).toEqual([]);
      const p = named(merged);
      expect(p.approvalRecords).toHaveLength(1);
      expect(approvalStates(p).filter((s) => s.current)).toEqual([]);
    }
  });

  // As after a merge of Git, or two folders: in one folder the second release is refused, and is not made again by itself.
  it('two releases with two labels both stand as Released, each as it was seen, and which one is current is asked', () => {
    const [mine, theirs] = [releaseIt(base, '9.1'), releaseIt(base, '9.2', 'Ben')];
    for (const [a, b] of ways(mine, theirs)) {
      const { conflicts } = mergeProjects(base, a, b);
      expect(conflicts.map(conflictId).sort()).toEqual(['baseline', 'baselineLabel', 'nextRelease']);
      for (const side of ['local', 'disk'] as const) {
        const { merged } = mergeProjects(base, a, b, Object.fromEntries(conflicts.map((c) => [conflictId(c), side])));
        const added = merged.baselines.filter((x) => x.label === '9.1' || x.label === '9.2');
        expect(added.map((x) => [x.label, x.state]).sort()).toEqual([['9.1', 'Released'], ['9.2', 'Released']]);
        expect(added.find((x) => x.label === '9.1')).toEqual(mine.baselines[0]);
        expect(added.find((x) => x.label === '9.2')).toEqual(theirs.baselines[0]);
        expect(merged.baseline).toBe((side === 'local' ? a : b).baseline);
      }
    }
  });
});
