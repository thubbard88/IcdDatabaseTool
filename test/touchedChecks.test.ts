// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { allStoreProblems, storeProblems } from '../src/core/stored/storable';
import type { StoredProject } from '../src/core/stored/storedProject';
import { stored } from '../src/core/stored/names';
import { commitChanges, pendingChanges } from '../src/core/changes';
import { changeId } from '../src/core/diff';
import { kept } from '../src/core/stored/records';
import { sampleProject } from '../src/webview/model/sample';
import { readProject } from '../src/storage/checked';
import { largeProject } from './largeProject';

/**
 * A save looks at the shape and the numbers only of records that were not found good before (storable.ts). Held here
 * against the check of every record: random edits of every kind of record, many of them with a fault.
 */

const sample = sampleProject();
const committed = commitChanges({ ...sample, committed: sample.committed }, pendingChanges(sample).map(changeId), { message: 'all', author: 'me', date: '2026-01-02T00:00:00.000Z' });
const PROJECT = kept(stored({
  ...committed,
  baselines: [{ label: 'R1', state: 'Released', date: '2026-01-02' }],
  approvalRecords: [], removedIds: { 'ICD-SIG-9999': 'Gone' }, lastChanged: { 'signals/ICD-SIG-0001': { by: 'me', at: '2026-01-02' } },
} as typeof sample));

function dice(seed: number) {
  let s = seed;
  return (n: number) => { s = (Math.imul(s, 48271) % 2147483647 + 2147483647) % 2147483647; return s % n; };
}
type Roll = ReturnType<typeof dice>;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const FAULTS: unknown[] = [NaN, Infinity, -Infinity, 7, -1, '', 'text', true, null, undefined, [], {}, [NaN], { x: 1 / 0 }, [['a']]];

/** The value with one change somewhere in it. What is not on the way to the change stays the same object, as after an edit. */
function edited(v: unknown, roll: Roll, depth = 0): unknown {
  const inside = Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0;
  if (inside && (depth === 0 || roll(depth < 3 ? 6 : 3))) {
    if (Array.isArray(v)) { const at = roll(v.length); return v.map((x, i) => (i === at ? edited(x, roll, depth + 1) : x)); }
    const o = v as Record<string, unknown>;
    const key = Object.keys(o)[roll(inside)];
    return { ...o, [key]: edited(o[key], roll, depth + 1) };
  }
  const way = roll(6);
  if (way === 0 && Array.isArray(v)) return [...v, v.length && roll(2) ? structuredClone(v[roll(v.length)]) : FAULTS[roll(FAULTS.length)]];
  if (way === 1 && Array.isArray(v)) return v.filter((_, i) => i !== roll(v.length || 1));
  if (way === 0 && isObj(v)) return { ...v, [['new', 'id', 'name', 'ports', 'rateHz', 'frames'][roll(6)]]: FAULTS[roll(FAULTS.length)] };
  if (way === 1 && isObj(v)) { const gone = Object.keys(v)[roll(inside || 1)]; return Object.fromEntries(Object.entries(v).filter(([k]) => k !== gone)); }
  // Still good: another text or number of the same kind.
  if (way === 2 && typeof v === 'string') return `${v} x`;
  if (way === 2 && typeof v === 'number') return v + 1;
  if (way === 3) return structuredClone(v);
  return FAULTS[roll(FAULTS.length)];
}

/** A read of a project none of whose objects was looked at before: it looks at all of them. */
function readOf(p: unknown): string {
  try { readProject(p); return 'read'; } catch (e) { return (e as Error).message; }
}

describe('the checks of what was touched', () => {
  it('give what the check of every record gives, on random edits with faults', () => {
    const keys = Object.keys(PROJECT);
    expect(keys).toEqual(expect.arrayContaining(['signals', 'subsystems', 'definitions', 'interfaces', 'devices', 'messages', 'realizations', 'subscriptions', 'buses', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes', 'history', 'baselines', 'committed']));
    let [good, bad] = [0, 0];
    const touched = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const roll = dice(seed * 977);
      let project: Record<string, unknown> = { ...PROJECT };
      expect(storeProblems(project as unknown as StoredProject)).toEqual([]);
      for (let step = 0; step < 60; step++) {
        const key = step % 11 === 10 ? 'committed' : keys[roll(keys.length)];
        const next: Record<string, unknown> = { ...project, [key]: edited(project[key], roll) };
        touched.add(key);
        const found = allStoreProblems(next as unknown as StoredProject);
        expect(storeProblems(next as unknown as StoredProject), `seed ${seed}, step ${step}, ${key}`).toEqual(found);
        expect(readOf({ ...next }), `seed ${seed}, step ${step}, read, ${key}`).toBe(readOf(structuredClone(next)));
        if (found.length) bad += 1; else good += 1;
        // Mostly on from here, also with a fault now and then, which then has to be found again and again.
        if (!found.length || roll(5) === 0) project = next;
        else if (roll(3) === 0) project = { ...PROJECT };
      }
    }
    expect(touched.size).toBeGreaterThanOrEqual(keys.length - 2);
    expect(good).toBeGreaterThan(300);
    expect(bad).toBeGreaterThan(600);
  }, 60_000);

  it('look at a record again only when it is another one', () => {
    const big = kept(stored(largeProject(20)));
    let looked = 0;
    const signal = new Proxy(big.signals[5], { get: (o, k) => { looked += 1; return Reflect.get(o, k) as unknown; } });
    const p = { ...big, signals: big.signals.map((s, i) => (i === 5 ? signal : s)) };
    expect(storeProblems(p)).toEqual([]);
    expect(looked).toBeGreaterThan(0);
    looked = 0;
    expect(storeProblems({ ...p, signals: [...p.signals] })).toEqual([]);
    expect(looked).toBe(0);
  });
});
