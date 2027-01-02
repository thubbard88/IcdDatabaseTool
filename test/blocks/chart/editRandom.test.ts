// @vitest-environment node
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import * as chartEdit from '../../../src/core/blocks/chart/edit';
import { isInner, stateTree } from '../../../src/core/blocks/chart/tree';
import { removePort, renamePort, setPlaces, setPort, type Result } from '../../../src/core/blocks/edit';
import { blockById } from '../../../src/core/blocks/find';
import type { Chart, Project, SoftwareBlock } from '../../../src/core/model/types';
import { numbers } from '../../../src/core/newNumbers';
import { designOf } from '../../../src/core/stored/migrate';
import { stored } from '../../../src/core/stored/names';
import { drawChart } from '../../../src/webview/components/chart/layout';
import { sampleProject } from '../../../src/webview/model/sample';
import { fromFiles, toFiles } from '../../present';
import { BLOCK, PORT, withBlocks } from '../fixture';

/*
 * Issue #447: random edits of a chart, also of a broken one as a Git merge can leave it. What must hold after every edit is
 * worked out here by itself, and not by the functions of edit.ts. A failure names the seed. SEEDS=500 runs more of them.
 */

const SEEDS = Number(process.env.SEEDS ?? 30);
const EDITS = 80;
const ID = BLOCK.modes;

type Random = (below: number) => number;
/** mulberry32 */
function randomFrom(seed: number): Random {
  let a = seed * 7919 + 1;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** Any write to it throws. What is frozen already is not gone through again. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(frozen); }
  return x;
}

const chartIn = (p: Project): Chart => blockById(p, ID)!.chart ?? { states: [], transitions: [] };
const actionsOf = (c: Chart) => c.states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]);
const records = (c: Chart) => new Map<string, object>([...c.states, ...c.transitions, ...actionsOf(c)].map((x) => [x.id, x]));

function dangling(c: Chart): string[] {
  const states = new Set(c.states.map((s) => s.id));
  const refs: [string, string | undefined][] = [
    ['start', c.start], ...c.states.flatMap((s): [string, string | undefined][] => [[`${s.id} outer`, s.outer], [`${s.id} start`, s.start]]),
    ...c.transitions.flatMap((t): [string, string | undefined][] => [[`${t.id} from`, t.from], [`${t.id} to`, t.to]]),
  ];
  return refs.filter(([, id]) => id !== undefined && !states.has(id)).map(([at, id]) => `${at} ${id}`);
}

/** Two transitions of one state and one sort with one order. */
function twice(c: Chart): string[] {
  const tree = stateTree({ ...c, ports: [] });
  const keys = c.transitions.map((t) => `${t.from} ${isInner(tree, t)} ${t.order}`);
  return [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))];
}

/** The transitions of each state and sort, in the order in which the evaluator looks at them. */
function looked(c: Chart): Map<string, string[]> {
  const tree = stateTree({ ...c, ports: [] });
  const out = new Map<string, string[]>();
  for (const t of [...c.transitions].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))) { const key = `${t.from} ${isInner(tree, t)}`; out.set(key, [...(out.get(key) ?? []), t.id]); }
  return out;
}

const news = (after: string[], before: string[]) => { const had = new Set(before); return after.filter((x) => !had.has(x)); };

function check(name: string, p: Project, r: Result, ever: Set<string>): void {
  if ('refused' in r) {
    expect(Object.keys(r)).toEqual(['refused']);
    expect(r.refused).toMatch(/^[^]{8,}\.$/);
    expect(r.refused).not.toMatch(/ICD-(BLK|BTY)/);
    return;
  }
  const q = r.project;
  const [a, b] = [chartIn(p), chartIn(q)];
  const [was, is] = [records(a), records(b)];
  for (const [id, x] of was) if (is.has(id) && is.get(id) !== x) expect(isDeepStrictEqual(is.get(id), x), `${id} is a copy`).toBe(false);
  if (q !== p) expect(isDeepStrictEqual(q, p), 'the project is a copy').toBe(false);
  for (const key of Object.keys(p) as (keyof Project)[]) if (!['blocks', 'blockPlaces', 'removedIds'].includes(key)) expect(q[key]).toBe(p[key]);
  for (const block of p.blocks!) if (block.id !== ID) expect(blockById(q, block.id)).toBe(block);
  for (const list of [b.states, b.transitions, ...b.states.flatMap((s) => [s.entry, s.during, s.exit])]) {
    if (!list) continue;
    const ids = list.map((x) => x.id);
    expect(ids.every((id, i) => i === 0 || ids[i - 1] < id), `sorted: ${ids.join()}`).toBe(true);
  }
  for (const s of b.states) for (const key of ['entry', 'during', 'exit'] as const) if (key in s) expect(s[key]!.length).toBeGreaterThan(0);
  expect([...was.keys()].filter((id) => !is.has(id) && !q.removedIds?.[id] && !q.removedIds?.[id.replace(/-A\d+$/, '')]), 'IDs that went and are not noted').toEqual([]);
  for (const id of is.keys()) if (!was.has(id)) { expect(id).toMatch(/^ICD-BLK-\d{6}-(S\d{6}(-A\d{6})?|T\d{6})$/); expect(ever.has(id), `${id} was given before`).toBe(false); }
  expect(news(dangling(b), dangling(a)), 'references to what is gone').toEqual([]);
  expect(news(twice(b), twice(a)), 'an order that is there twice').toEqual([]);
  // No edit but the one of the order changes which of two transitions comes first, where both stay with their state and sort.
  if (name !== 'setTransitionOrder') {
    const then = looked(a);
    for (const [key, ids] of looked(b)) { const stayed = (then.get(key) ?? []).filter((id) => ids.includes(id)); expect(ids.filter((id) => stayed.includes(id)), `the order at ${key}`).toEqual(stayed); }
  }
  // A number that stays gets no other unit but by the person who confirms it.
  if (name !== 'confirmCondition' && name !== 'confirmAction') {
    const unitAt = (t: Chart['transitions'][number]) => t.units?.[`${ID}-P100003`];
    for (const t of b.transitions) { const old = a.transitions.find((x) => x.id === t.id); if (old && /alt [<>] \d/.test(old.condition ?? '') && /alt [<>] \d/.test(t.condition ?? '') && /\d+/.exec(/alt [<>] \d+/.exec(old.condition!)![0])![0] === /\d+/.exec(/alt [<>] \d+/.exec(t.condition!)![0])![0]) expect(unitAt(t), `${t.id}: ${old.condition} to ${t.condition}`).toBe(unitAt(old)); }
  }
  const tree = stateTree({ ...b, ports: [] });
  for (const s of b.states) if (a.states.some((x) => x.id === s.id && x.outer !== s.outer)) expect(tree.holds(s.id, s.outer ?? ''), `${s.name} inside itself`).toBe(false);
  // What is gone is named.
  for (const id of [...a.states, ...a.transitions].map((x) => x.id)) if (!is.has(id)) expect(r.gone?.some((g) => g.id === id), `${id} in gone`).toBe(true);
  for (const g of r.gone ?? []) expect(g.text).not.toMatch(/ICD-(BLK|BTY)|undefined/);
}

const NAMES = ['Off', 'On', 'Wait', 'Run', 'Fault', ' ', 'Off'];
const CONDITIONS = ['', 'alarm', '!alarm', 'alarm &&', 'alt > 5', 'alt > 5 &&', 'alarm && alt > 5', 'after(2, sec)', 'duration(alarm, sec) > 1 && alt < 7'];

function randomEdit(p: Project, n: Random, from: ReturnType<typeof numbers>): [string, Result] {
  const one = <T,>(list: readonly T[]): T => list[n(list.length)];
  const c = chartIn(p);
  const state = () => (n(30) && c.states.length ? one(c.states).id : 'ICD-BLK-999999-S999999');
  const move = () => (n(30) && c.transitions.length ? one(c.transitions).id : 'ICD-BLK-999999-T999999');
  const action = (id: string) => { const s = c.states.find((x) => x.id === id); const all = s ? [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])] : []; return n(3) && all.length ? one(all).id : undefined; };
  const when = () => one(chartEdit.WHEN);
  const ports = [PORT.mode, PORT.modesAlarm, `${ID}-P100005`, `${ID}-P100005`, 'gone'];
  const s = state();
  switch (n(23)) {
    case 22: return ['setDescription', chartEdit.setDescription(p, ID, n(2) ? s : move(), one(['', 'Why', ' Because of the cold start ']))];
    case 0: case 1: case 2: return ['addState', chartEdit.addState(p, ID, { name: n(2) ? one(NAMES) : `s${n(1000)}`, ...(n(3) === 0 && { outer: state() }) }, from)];
    case 3: return ['renameState', chartEdit.renameState(p, ID, s, n(2) ? one(NAMES) : `s${n(1000)}`)];
    case 4: return n(2) ? ['removeState', chartEdit.removeState(p, ID, s)] : ['addState', chartEdit.addState(p, ID, { name: `t${n(1000)}` }, from)];
    case 5: return ['moveState', chartEdit.moveState(p, ID, s, n(4) ? state() : undefined)];
    case 6: return ['setStart', chartEdit.setStart(p, ID, s)];
    case 7: return ['removeStart', chartEdit.removeStart(p, ID, n(2) ? s : undefined)];
    case 8: case 9: case 10: return ['addTransition', chartEdit.addTransition(p, ID, { from: s, to: n(5) ? state() : s, condition: one(CONDITIONS) }, from)];
    case 11: return ['setCondition', chartEdit.setCondition(p, ID, move(), one(CONDITIONS))];
    case 12: return ['confirmCondition', chartEdit.confirmCondition(p, ID, move())];
    case 13: return ['setEnds', chartEdit.setEnds(p, ID, move(), n(2) ? { from: state() } : { to: state() })];
    case 14: return ['setTransitionOrder', chartEdit.setTransitionOrder(p, ID, move(), n(5))];
    case 15: return ['removeTransition', chartEdit.removeTransition(p, ID, move())];
    case 16: case 17: return ['setAction', chartEdit.setAction(p, ID, s, when(), { id: action(s), port: one(ports), value: one(['5', '6', 'true', 'Mode::Active', 'alarm', '', 'x +']) }, from)];
    case 18: {
      // Of a state that has one, so that it is mostly there.
      const holds = c.states.filter((x) => x.entry || x.during || x.exit);
      const of = holds.length ? one(holds).id : s;
      return n(3) ? ['confirmAction', chartEdit.confirmAction(p, ID, of, action(of) ?? 'none')] : ['removeAction', chartEdit.removeAction(p, ID, of, action(of) ?? 'none')];
    }
    // Another name for the port that the conditions name, and back; and seldom the port of an action goes.
    case 19: { const at = blockById(p, ID)!.ports.find((x) => x.id === `${ID}-P100003`)!; return ['port', renamePort(p, at.id, at.name === 'alt' ? 'height' : 'alt')]; }
    case 20: return n(40) ? ['addState', chartEdit.addState(p, ID, { name: `u${n(1000)}` }, from)] : ['port', removePort(p, PORT.modesAlarm)];
    // Another unit for a port, or none, so that old numbers are there.
    default: return ['unit', setPort(p, `${ID}-P10000${n(2) ? 3 : 5}`, { type: { base: 'double', ...(n(4) && { unit: one(['m', 'ft']) }) } })];
  }
}

/** As a Git merge or a hand can leave it: references to anything or nothing, and states inside each other. The shape stays right. */
function broken(p: Project, n: Random): Project {
  const c = chartIn(p);
  const one = <T,>(list: readonly T[]): T => list[n(list.length)];
  const ids = [...c.states.map((s) => s.id), `${ID}-S888888`];
  const chart: Chart = {
    ...c,
    states: c.states.map((s) => ({ ...s, ...(n(5) === 0 && { outer: one(ids) }), ...(n(6) === 0 && { start: one(ids) }), ...(n(6) === 0 && { name: one(['Off', 'On']) }) })),
    transitions: c.transitions.map((t) => ({ ...t, ...(n(9) === 0 && { from: one(ids) }), ...(n(9) === 0 && { to: one(ids) }), ...(n(5) === 0 && { order: 1 }) })),
  };
  return { ...p, blocks: p.blocks!.map((b): SoftwareBlock => (b.id === ID ? { ...b, chart } : b)) as Project['blocks'] };
}

/** A project as it comes from a folder, with ports that have units. */
const clean = ((): Project => {
  const s = sampleProject();
  const p = withBlocks(fromFiles(toFiles(stored({ ...s, committed: designOf(stored(s)), commitDraft: '' }))));
  const more = ['alt', 'speed'].map((name, i) => ({ id: `${ID}-P10000${3 + i}`, name, place: 3 + i, direction: 'in' as const, type: { base: 'double', unit: 'm' } }));
  const level = { id: `${ID}-P100005`, name: 'level', place: 5, direction: 'out' as const, type: { base: 'double', unit: 'm' } };
  return { ...p, blocks: p.blocks!.map((b) => (b.id === ID ? { ...b, ports: [...b.ports, ...more, level] } : b)) as Project['blocks'] };
})();

describe('random edits of a chart', () => {
  it.each(['whole', 'broken'])('keep a %s chart in order', (sort) => {
    const done = new Map<string, number>();
    for (let seed = 1; seed <= SEEDS; seed++) {
      const n = randomFrom(seed);
      const from = numbers(n);
      let p = frozen(clean);
      const ever = new Set(records(chartIn(p)).keys());
      for (let i = 0; i < EDITS; i++) {
        if (sort === 'broken' && i % 20 === 15) p = frozen(broken(p, n));
        let name = '?';
        try {
          const [made, r] = randomEdit(p, n, from);
          name = made;
          if (name !== 'unit' && name !== 'port') check(name, p, r, ever);
          if ('refused' in r) continue;
          if (r.project !== p) done.set(name, (done.get(name) ?? 0) + 1);
          p = frozen(r.project);
          for (const id of records(chartIn(p)).keys()) ever.add(id);
          // The drawing ends, and has each state once. Storing its places changes no block.
          const drawn = drawChart(p, blockById(p, ID)!);
          expect(drawn.states.length).toBe(new Set(chartIn(p).states.map((s) => s.id)).size);
          if (i % 10 === 0) { const placed = setPlaces(p, ID, drawn.places); if ('project' in placed) p = frozen(placed.project); }
        } catch (e) { throw new Error(`Seed ${seed}, edit ${i}, ${name}: ${(e as Error).message}`, { cause: e }); }
      }
      // What the edits made can be written and read again.
      const again = fromFiles(toFiles(p));
      expect([again.blocks, again.blockPlaces], `seed ${seed}`).toEqual([p.blocks, p.blockPlaces]);
    }
    const all = ['addState', 'renameState', 'removeState', 'moveState', 'setStart', 'removeStart', 'addTransition', 'setCondition', 'confirmCondition', 'setEnds', 'setTransitionOrder', 'removeTransition', 'setAction', 'removeAction', 'confirmAction', 'setDescription'];
    expect(all.filter((name) => !done.get(name))).toEqual([]);
  }, 120_000);
});
