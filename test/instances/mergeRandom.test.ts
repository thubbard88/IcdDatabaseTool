// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { named } from '../../src/core/stored/names';
import { designOfStored, kept, opened } from '../../src/core/stored/records';
import { checksum } from '../../src/core/sha256';
import { runChecks } from '../../src/core/checks';
import { commitChanges, pendingChanges, withWords } from '../../src/core/changes';
import { historyProblems, mergeProjects } from '../../src/core/commits';
import { changeId, conflictId, diff, overlapping, same, valueAt } from '../../src/core/diff';
import { allRevisions, revisionSum, type AnyRevision } from '../../src/core/instances/edit';
import { changeSource, subscribe } from '../../src/core/instances/subscriptions';
import { asksAbout, newlyDangling } from '../../src/core/instances/references';
import { inputsOf } from '../../src/core/instances/values';
import { repeatedRecordIds } from '../../src/core/instances/form';
import type { InstanceDesign, NewId } from '../../src/core/instances/types';
import { editRecords } from '../../src/core/editRecords';
import type { Project } from '../../src/core/model/types';
import { dice, giver, withConfiguration, type Dice } from './fixtures';
import { projectOf } from './project';
import { starts, step } from './randomEdits';

/** Fills or changes inputs, and names variables for what they bring. The other random edits seldom do that to one input twice. */
function sources(p: Project, r: Dice, who: string): Project {
  let q = p;
  for (let i = 1; i <= 8; i++) {
    q = editRecords(q, (d) => {
      const device = r.pick(d.devices);
      const input = r.pick(inputsOf(d, device.id).length ? inputsOf(d, device.id) : [undefined]);
      const had = d.subscriptions.find((s) => s.device === device.id && s.input === input?.id);
      if (had && r.chance(0.4)) return { design: { ...d, mappings: d.mappings.map((x) => (x.subscriptionId === had.id ? { ...x, variable: `${who}_${i}` } : x)) }, problems: [], notes: [] };
      const messageId = r.pick(d.messages.filter((m) => !input || input.accepts.includes(m.definition)).concat(d.messages[0])).id;
      const result = had ? changeSource(d, had.id, messageId) : subscribe(d, { messageId, device: device.id, ...(input ? { input: input.id } : {}) });
      const s = result.design.subscriptions.find((x) => x.messageId === messageId && x.device === device.id);
      const signalId = result.design.definitions.flatMap((x) => x.revisions).find((x) => x.id === d.messages.find((m) => m.id === messageId)!.definition)?.signalIds[0];
      if (result.problems.length || !s || !signalId || result.design.mappings.some((x) => x.device === device.id && x.signalId === signalId)) return result;
      return { ...result, design: { ...result.design, mappings: [...result.design.mappings, { device: device.id, signalId, variable: `${who}_${i}`, type: 'real', requirement: '', subscriptionId: s.id }] } };
    }).project;
    if (r.chance(0.2)) q = commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: `${who} source ${i}`, date: '2026-12-24T10:00:00Z' });
  }
  return q;
}
/** Inputs with more than one source. */
const crowded = (d: InstanceDesign) => { const all = d.subscriptions.flatMap((s) => (s.input === undefined ? [] : [`${s.device} ${s.input}`])); return all.filter((x, i) => all.indexOf(x) !== i); };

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
        const full = new Set([was, own, theirs].flatMap(crowded));
        expect(crowded(d).filter((x) => !full.has(x)), `${at}: an input with two sources`).toEqual([]);
        const labels = new Set([was, own, theirs].flatMap(twiceLabelled));
        expect(twiceLabelled(d).filter((x) => !labels.has(x)), `${at}: a label twice`).toEqual([]);
        for (const x of allRevisions(d)) if (x.released) expect(x.released.checksum, `${at}: ${x.id}`).toBe(revisionSum(x));
        const now = new Map(allRevisions(d).map((x) => [x.id, x]));
        // Two new records with one number: one of them was chosen, as a whole.
        const chosen = new Set(conflicts.filter((c) => c.path.length === 2 && c.base === undefined).map((c) => c.path[1]));
        const theirReleased = [...theirs.definitions, ...theirs.interfaces].filter((x) => !chosen.has(x.id)).flatMap((x): AnyRevision[] => x.revisions);
        for (const x of theirReleased) if (x.state === 'released') expect(checksum(now.get(x.id)), `${at}: ${x.id} was released there`).toBe(checksum(x));
        expect(historyProblems(merged), at).toEqual([]);
        // What leads nowhere and did not before is told, and Checks gives an error for it.
        const loose = newlyDangling(d, own, theirs).filter(asksAbout);
        if (loose.length) {
          expect(notes.join(' '), `${at}: ${loose.map((x) => x.key).join()}`).toMatch(/do not fit yet, see Checks: .*, which does not exist\./);
          const errors = runChecks(named(merged)).findings.filter((f) => f.level === 'Error').map((f) => JSON.stringify(f));
          // By ID, or by the name that the other one had for it.
          const nameOf = (id: string) => [was, own, theirs].flatMap((q) => q.devices).find((y) => y.id === id)?.name ?? id;
          for (const x of loose) expect(errors.some((e) => [x.record[1], x.item, x.id, nameOf(x.id)].some((y) => e.includes(y))), `${at}: ${x.key}`).toBe(true);
        }
        // Nothing that they took out and committed is back in the committed design, unless that was asked.
        const [wasEarly, theirEarly, nowEarly] = [base, disk, merged].map((p) => kept(p).committed);
        const about = conflicts.flatMap((c) => [c, ...(c.also ?? [])]);
        for (const c of diff(wasEarly, theirEarly)) if (c.after === undefined && c.path.length === 2 && valueAt(own, c.path) !== undefined && !about.some((x) => overlapping(x, c))) expect(valueAt(nowEarly, c.path), `${at}: ${changeId(c)} is back in the committed design`).toBeUndefined();
        expect(same(design(named(opened(kept(merged)))), d), at).toBe(true);
        // What the other person stored is there, or was asked about, or is said.
        const asked = conflicts.flatMap((c) => [c, ...(c.also ?? [])]).map((c) => c.path);
        for (const c of diff(was, theirs)) {
          if (asked.some((a) => a.every((x, i) => i >= c.path.length || x === c.path[i]))) continue;
          const held = valueAt(d, c.path);
          if (!same(held, c.after) && !(c.path[0] === 'realizations' && c.path[2] === 'frames')) {
            // Something of ours can be in it as well: then it holds at least what they put there. The name of something that an answer removed goes with that.
            const removed = (x: unknown) => typeof x === 'string' && x.startsWith('ICD-') && conflicts.some((y) => y.whole) && !JSON.stringify(d).includes(`"id":"${x}"`);
            expect(diff(c.after, held).filter((x) => x.before !== undefined && x.after === undefined && !followed(x.before) && !removed(x.before)), `${at}: ${changeId(c)} ${notes.join(' ')}`).toEqual([]);
          }
        }
      }
    }
    expect(clashes).toBeGreaterThan(0);
  }, 60_000);

  it('ask once about an input with two sources, and take its variables from the same person', () => {
    let [asked, settled] = [0, 0];
    for (let seed = 1; seed <= 60; seed++) {
      const r = dice(seed * 15485863);
      const s = withConfiguration();
      s.d.messages.push({ ...s.d.messages.find((m) => m.id === s.sources[0])!, id: 'ICD-MSG-0303', code: 'CFG_3' });
      const all = (q: Project, who: string) => (seed % 2 ? q : commitChanges(q, pendingChanges(q).map(changeId), { author: who, message: `${who} last`, date: '2026-12-24T11:00:00Z' }));
      const base = all(sources(projectOf(s.d), r, 'Start'), 'Start');
      const [mine, disk] = [all(sources(base, r, 'Own'), 'Own'), all(sources(base, r, 'Ann'), 'Ann')];
      const { conflicts } = mergeProjects(base, mine, disk);
      for (const pick of ['local', 'disk', 'mixed'] as const) {
        const at = `seed ${seed}, ${pick}`;
        const choice = Object.fromEntries(conflicts.map((c) => [conflictId(c), pick === 'mixed' ? r.pick(['local', 'disk'] as const) : pick]));
        const { merged } = mergeProjects(base, mine, disk, choice);
        const [d, own, theirs] = [merged, mine, disk].map(design);
        expect(crowded(d), `${at}: an input with two sources`).toEqual([]);
        expect(historyProblems(merged), at).toEqual([]);
        if (pick === 'local' && mine.history.length <= base.history.length + 1 && !pendingChanges(base).length && !pendingChanges(mine).length && !pendingChanges(disk).length) { settled += 1; expect(pendingChanges(merged), at).toEqual([]); }
        expect(conflicts.filter((c) => c.path.length < 2).map((c) => c.path), `${at}: a whole list`).toEqual([]);
        for (const c of conflicts) if (c.also) {
          asked += 1;
          const from = choice[conflictId(c)] === 'local' ? own : theirs;
          for (const x of [c, ...c.also]) expect(valueAt(d, x.path), `${at}: ${x.path.join('/')}`).toEqual(valueAt(from, x.path));
        }
        // No variable is for a source that is gone, unless it was so for one of the two.
        const loose = (q: InstanceDesign) => q.mappings.filter((x) => x.subscriptionId !== undefined && !q.subscriptions.some((y) => y.id === x.subscriptionId)).map((x) => `${x.device} ${x.signalId} ${x.subscriptionId}`);
        const known = new Set([own, theirs].flatMap(loose));
        expect(loose(d).filter((x) => !known.has(x)), `${at}: a variable without its source`).toEqual([]);
      }
    }
    expect(asked).toBeGreaterThan(20);
    expect(settled).toBeGreaterThan(0);
  }, 60_000);
});
