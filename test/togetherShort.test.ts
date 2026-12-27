// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { historyProblems, mergeProjects } from '../src/core/commits';
import { changeId, diff, same, valueAt } from '../src/core/diff';
import { editRecords } from '../src/core/editRecords';
import type { InstanceDesign } from '../src/core/instances/types';
import type { Project } from '../src/core/model/types';
import { canonical } from '../src/core/sha256';
import { designOfStored, kept, opened } from '../src/core/stored/records';
import type { StoredProject } from '../src/core/stored/storedProject';
import { needs, PLAIN, shortWay, together } from '../src/core/together';
import { sampleProject } from '../src/webview/model/sample';
import { dice, giver, type Dice } from './instances/fixtures';
import { projectOf } from './instances/project';
import { starts, step } from './instances/randomEdits';

/**
 * The short way of a save against `mergeProjects`: where it is taken, both give the same project, and the merge has no
 * question and no note. If it were taken where the merge asks, edits would be lost or mixed up without a word.
 */

type Obj = Record<string, unknown>;
const lists = (p: StoredProject) => p as unknown as Record<string, Obj[] | undefined>;
const NOW = '2026-12-24T10:00:00Z';
const NUMBERS = new Set(['min', 'max', 'rateHz', 'latencyMs', 'endToEndMs', 'accuracy', 'bandwidthHz', 'maxRate', 'bitRate', 'loadLimitPct']);
const value = (field: string, r: Dice): unknown => (r.chance(0.1) ? undefined : field === 'diagram' ? { x: r.below(900), y: r.below(900) } : field === 'power' ? { supply: `${r.below(90)} V` } : ['collapsed', 'draft', 'onChange'].includes(field) ? r.chance(0.5) : NUMBERS.has(field) ? 1 + r.below(90) : `word ${r.below(1e6)}`);
const put = (p: StoredProject, collection: string, at: number, x: Obj): StoredProject => ({ ...p, [collection]: lists(p)[collection]!.map((y, i) => (i === at ? { ...y, ...x } : y)) });

/** Some plain edits, on as many records. */
function plain(p: Project, r: Dice): { project: Project; touched: [string, number, string][] } {
  let s = kept(p);
  const touched: [string, number, string][] = [];
  for (let i = 0; i <= r.below(4); i++) {
    const collection = r.pick(Object.keys(PLAIN));
    const n = lists(s)[collection]?.length;
    if (!n) continue;
    const [at, field] = [r.below(n), r.pick([...PLAIN[collection as keyof typeof PLAIN] as readonly string[]])];
    s = put(s, collection, at, { [field]: value(field, r) });
    touched.push([collection, at, field]);
  }
  return { project: opened(s), touched };
}
/** Any edits at all, now and then committed, and now and then on what the other one touched. */
function anything(p: Project, r: Dice, touched: [string, number, string][]): Project {
  let q = p;
  for (let i = 1; i <= 1 + r.below(8); i++) {
    q = editRecords(q, (d, newId) => step(d, r, (kind, within) => (within === undefined && kind !== 'deviceType' ? giver(200000 + 100 * i) : newId)(kind, within), i).result).project;
    if (r.chance(0.2)) q = commitChanges(q, pendingChanges(q).map(changeId), { author: 'Ann', message: `Ann ${i}`, date: NOW });
  }
  if (touched.length && r.chance(0.2)) {
    const [collection, at, field] = r.pick(touched);
    const s = kept(q);
    if (lists(s)[collection]?.[at]) q = opened(put(s, collection, at, r.chance(0.5) ? { [field]: value(field, r) } : { aside: { x: r.below(9) } }));
  }
  return q;
}

/** Everything that differs in the design, record by record. */
const edits = (a: Project, b: Project) => diff(designOfStored(kept(a)), designOfStored(kept(b)));

/** ICD_MERGES=2000 plays more of them. */
const SEEDS = Number(process.env.ICD_MERGES) || 120;

describe('two saves that go through', () => {
  it.each(starts)('lose no edit of either without a word, for random edits of %s', (_name, make) => {
    const count = { through: 0, noted: 0, asked: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(seed * 15485863);
      const base = projectOf(make(r));
      const few = (p: Project, from: number): Project => {
        let q = p;
        for (let i = 1; i <= 1 + r.below(3); i++) q = editRecords(q, (d, newId) => step(d, r, (kind, within) => (within === undefined && kind !== 'deviceType' ? giver(from + 100 * i) : newId)(kind, within), i).result).project;
        return r.chance(0.3) ? commitChanges(q, pendingChanges(q).map(changeId), { author: 'Ann', message: 'Ann', date: NOW }) : q;
      };
      const [mine, theirs] = [few(base, 100000), few(base, 200000)];
      const result = together(base, mine, theirs);
      if ('asks' in result) { count.asked += 1; expect(result.asks.length + result.why.length).toBeGreaterThan(0); continue; }
      count.through += 1;
      expect(historyProblems(result.project), `seed ${seed}`).toEqual([]);
      if (result.notes.length) { count.noted += 1; continue; }
      // Two new LRUs that are equal are one, with the ID of the stored one.
      const twins = new Set(designOfStored(kept(theirs)).devices.map((d) => d.name));
      for (const by of [mine, theirs]) for (const c of edits(base, by)) {
        // A frame that is sent comes and goes with the one in the definition.
        if (c.path[0] === 'realizations' && c.path[2] === 'frames') continue;
        const bare = (x: unknown) => (c.path[0] === 'realizations' && c.path.length === 2 && x ? { ...x, frames: [] } : x);
        if (by === mine && c.path[0] === 'devices' && c.path.length === 2 && c.before === undefined && twins.has((c.after as { name: string }).name)) continue;
        expect(same(bare(valueAt(designOfStored(kept(result.project)), c.path)), bare(c.after)), `seed ${seed}: ${changeId(c)}`).toBe(true);
      }
    }
    expect(count.through, JSON.stringify(count)).toBeGreaterThan(20);
    expect(count.asked, JSON.stringify(count)).toBeGreaterThan(0);
  });
});

describe('the short way', () => {
  it.each(starts)('gives what the merge gives, for random edits of %s, and is really taken', (_name, make) => {
    const count = { pairs: 0, changed: 0, committed: 0, short: 0, asked: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = dice(seed * 7919);
      const base = projectOf(make(r));
      const mine = plain(base, r);
      const theirs = anything(base, r, mine.touched);
      count.pairs += 1;
      if (canonical(kept(theirs)) !== canonical(kept(base))) count.changed += 1;
      if (theirs.history.length !== base.history.length) count.committed += 1;
      const short = shortWay(kept(base), kept(mine.project), kept(theirs));
      const { merged, conflicts, notes } = mergeProjects(base, mine.project, theirs);
      if (conflicts.length) count.asked += 1;
      if (!short) continue;
      count.short += 1;
      expect([conflicts, notes], `seed ${seed}`).toEqual([[], []]);
      expect(canonical(kept(opened(short))) === canonical(kept(merged)), `seed ${seed}: ${JSON.stringify(mine.touched)}`).toBe(true);
    }
    // It is of no use when it is seldom taken, and the test says nothing when nobody else did anything.
    expect(count.short, JSON.stringify(count)).toBeGreaterThan(60);
    expect(count.changed, JSON.stringify(count)).toBeGreaterThan(60);
    expect(count.committed).toBeGreaterThan(20);
    expect(count.asked).toBeGreaterThan(0);
  });

  const base = opened(kept({ ...sampleProject(), commitDraft: '' }));
  const b = kept(base);
  const other = put(b, 'signals', 1, { description: 'by Ben' });
  const refused = (mine: StoredProject, theirs = other) => expect(shortWay(b, mine, theirs)).toBeUndefined();

  it('keeps the objects that nobody touched, and gives the same project as `together`', () => {
    const mine = put(b, 'signals', 0, { description: 'mine' });
    const short = shortWay(b, mine, other)!;
    expect(short.signals[0]).toBe(mine.signals[0]);
    expect(short.signals[1]).toBe(other.signals[1]);
    expect(short.messages).toBe(other.messages);
    expect(together(base, opened(mine), opened(other))).toEqual({ project: opened(short), notes: [] });
  });

  it('is not taken for a field that is not on the list, in any kind of record', () => {
    for (const [collection, records] of Object.entries(b)) {
      if (!Array.isArray(records) || typeof records[0] !== 'object') continue;
      // Also one that is new in the model.
      refused(put(b, collection, 0, { newInTheModel: 1 }));
      const fields = PLAIN[collection as keyof InstanceDesign] as readonly string[] | undefined;
      for (const field of new Set(records.flatMap((x) => Object.keys(x as object)))) if (!fields?.includes(field)) refused(put(b, collection, 0, { [field]: 'other' }));
    }
    refused({ ...b, newInTheModel: 1 } as unknown as StoredProject);
    refused({ ...b, nextRelease: 'other' });
  });

  it('has no name, ID, label or reference on its list', () => {
    for (const fields of Object.values(PLAIN) as (readonly string[])[]) for (const f of fields) expect(f).not.toMatch(/^(id|uid|name|label|code|type|unit|protocol|ref|variable|path|settings)$|Ids?$/);
  });

  it('is not taken when a record was added, removed or moved, or when the other touched the same record', () => {
    refused({ ...b, signals: [...b.signals, { ...b.signals[0], id: 'ICD-SIG-777777', name: '[New]' }] });
    refused({ ...b, signals: b.signals.slice(1) });
    refused({ ...b, signals: [b.signals[1], b.signals[0], ...b.signals.slice(2)] });
    refused(put(b, 'signals', 1, { rateHz: 5 }));
    refused(put(b, 'signals', 0, { rateHz: 5 }), { ...b, signals: b.signals.slice(1) });
    refused({ ...b, commitDraft: 'mine' }, { ...b, commitDraft: 'theirs' });
    expect(shortWay(b, { ...b, commitDraft: 'mine' }, other)?.commitDraft).toBe('mine');
  });

  it('is not taken when what an edited record names is gone', () => {
    const at = b.devices.findIndex((d) => d.ports.some((p) => p.bus));
    const mine = put(b, 'devices', at, { title: 'mine' });
    const bus = b.devices[at].ports.find((p) => p.bus)!.bus;
    expect(needs({ records: new Map([['devices', new Map([['x', { before: {}, after: mine.devices[at] as unknown as Obj }]])]]) }).has(`buses/${bus}`)).toBe(true);
    refused(mine, { ...b, buses: b.buses.filter((x) => x.id !== bus) });
    expect(shortWay(b, mine, other)).toBeDefined();
  });

  it('is not taken where the merge would tell of something, or put it right, in the stored version alone', () => {
    const mine = put(b, 'signals', 0, { rateHz: 5 });
    refused(mine, { ...b, history: b.history.slice(1) });
    refused(mine, { ...b, integrationNewer: 9 });
    const r = b.realizations.findIndex((x) => x.frames.length && x.encodingId);
    refused(mine, put(b, 'realizations', r, { frames: [] }));
    refused(mine, { ...b, signals: [...b.signals, b.signals[3]] });
  });

  it('does not count marks that came along, as the host makes them', () => {
    const mine = { ...put(b, 'signals', 0, { rateHz: 5 }), lastChanged: { 'signals/x': { by: 'Ann', at: NOW } } };
    expect(shortWay(b, mine, other)?.lastChanged).toEqual(other.lastChanged);
  });
});
