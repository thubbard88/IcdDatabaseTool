// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { designOfStored, kept, opened } from '../../src/storage/records';
import { checksum } from '../../src/model/keys';
import { commitChanges, pendingChanges, withWords } from '../../src/webview/lib/changes';
import { historyProblems, mergeProjects } from '../../src/webview/lib/commits';
import { changeId, conflictId, diff, same, valueAt } from '../../src/webview/lib/diff';
import { allRevisions, revisionSum, type AnyRevision } from '../../src/webview/lib/instances/edit';
import { repeatedRecordIds } from '../../src/webview/lib/instances/form';
import type { InstanceDesign, NewId } from '../../src/webview/lib/instances/types';
import { editRecords } from '../../src/webview/model/instances';
import type { Project } from '../../src/webview/model/types';
import { dice, giver, type Dice } from './fixtures';
import { projectOf } from './project';
import { starts, step } from './randomEdits';

/** Two people who each make some random edits on one project, and commit now and then. */

const design = (p: Project) => designOfStored(kept(p));
/** Numbers of new records are drawn at random, so two people hardly ever get the same. In the tests they always would: `own` gives others. */
function worked(p: Project, r: Dice, who: string, own?: NewId): Project {
  let q = p;
  for (let i = 1; i <= 12; i++) {
    q = editRecords(q, (d, newId) => step(d, r, own ? (kind, within) => (within === undefined && kind !== 'deviceType' ? own : newId)(kind, within) : newId, i).result).project;
    if (r.chance(0.15)) q = commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: `${who} ${i}`, date: '2026-12-24T10:00:00Z' });
  }
  return q;
}
/** A sent frame with no value of its own: it comes and goes with the one in the definition. */
const followed = (x: unknown) => typeof x === 'object' && x !== null && 'of' in x && Object.keys(x).every((k) => k === 'id' || k === 'of');
const twiceLabelled = (d: InstanceDesign) => [...d.definitions, ...d.interfaces].flatMap((x) => { const all = x.revisions.map((y) => y.label); return all.filter((l, i) => all.indexOf(l) !== i).map((l) => `${x.id} ${l}`); });

describe('random edits of two people, put together', () => {
  it.each(starts)('of %s keep what is released, give no ID twice and lose nothing unseen', (_name, make) => {
    let clashes = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const r = dice(seed * 104729);
      const base = projectOf(make(r));
      const [mine, disk] = [worked(base, r, 'Own'), worked(base, r, 'Ann', seed % 3 ? giver(200000) : undefined)];
      const { conflicts } = mergeProjects(base, mine, disk);
      for (const c of conflicts) {
        clashes += 1;
        const { said } = withWords(base, c, [mine, disk]);
        expect(said.length, `seed ${seed}: ${conflictId(c)}`).toBeGreaterThan(0);
      }
      for (const pick of ['local', 'disk', 'mixed'] as const) {
        const at = `seed ${seed}, ${pick}`;
        const { merged, notes } = mergeProjects(base, mine, disk, Object.fromEntries(conflicts.map((c) => [conflictId(c), pick === 'mixed' ? r.pick(['local', 'disk'] as const) : pick])));
        const [d, was, own, theirs] = [merged, base, mine, disk].map(design);
        const known = new Set([was, own, theirs].flatMap(repeatedRecordIds));
        expect(repeatedRecordIds(d).filter((id) => !known.has(id)), `${at}: an ID twice`).toEqual([]);
        const labels = new Set([was, own, theirs].flatMap(twiceLabelled));
        expect(twiceLabelled(d).filter((x) => !labels.has(x)), `${at}: a label twice`).toEqual([]);
        for (const x of allRevisions(d)) if (x.released) expect(x.released.checksum, `${at}: ${x.id}`).toBe(revisionSum(x));
        const now = new Map(allRevisions(d).map((x) => [x.id, x]));
        // Two new records with one number: one of them was chosen, as a whole.
        const chosen = new Set(conflicts.filter((c) => c.path.length === 2 && c.base === undefined).map((c) => c.path[1]));
        const theirReleased = [...theirs.definitions, ...theirs.interfaces].filter((x) => !chosen.has(x.id)).flatMap((x): AnyRevision[] => x.revisions);
        for (const x of theirReleased) if (x.state === 'released') expect(checksum(now.get(x.id)), `${at}: ${x.id} was released there`).toBe(checksum(x));
        expect(historyProblems(merged), at).toEqual([]);
        expect(same(design(named(opened(kept(merged)))), d), at).toBe(true);
        // What the other person stored is there, or was asked about, or is said.
        const asked = conflicts.map((c) => c.path);
        for (const c of diff(was, theirs)) {
          if (asked.some((a) => a.every((x, i) => i >= c.path.length || x === c.path[i]))) continue;
          const held = valueAt(d, c.path);
          if (!same(held, c.after) && !(c.path[0] === 'realizations' && c.path[2] === 'frames')) {
            // Something of ours can be in it as well: then it holds at least what they put there.
            expect(diff(c.after, held).filter((x) => x.before !== undefined && x.after === undefined && !followed(x.before)), `${at}: ${changeId(c)} ${notes.join(' ')}`).toEqual([]);
          }
        }
      }
    }
    expect(clashes).toBeGreaterThan(0);
  }, 60_000);
});
