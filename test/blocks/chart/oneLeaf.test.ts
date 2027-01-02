// @vitest-environment node
import { expect, it } from 'vitest';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import { startChart, stepChart, type PortValues } from '../../../src/core/blocks/chart/step';
import { isInner, stateTree } from '../../../src/core/blocks/chart/tree';
import type { Chart, ChartState } from '../../../src/core/blocks/chart/types';
import { random, run, shuffled } from './charts';
import { secondRun } from './second';

/** Random charts and random values. A failure names the seed of its chart. */

const CONDITIONS = ['a', '!b', 'x > 3', 'x <= y', 'a && b', 'duration(a, sec) >= 0.25', 'duration(x > 3 || b, msec) > 300', 'after(0.35, sec)', 'duration(a) > 0.1 && duration(b) < 0.4', 'x != 3 && after(100, msec)'];

function randomChart({ below, of }: ReturnType<typeof random>): Chart {
  const states: ChartState[] = [];
  for (let i = 0, n = 1 + below(9); i < n; i++) {
    const outer = i > 0 && below(3) ? of(states).id : undefined;
    const set = (when: string) => (below(2) ? [{ id: `s${i}-${when}-1`, port: 'n', value: String(i) }, { id: `s${i}-${when}-2`, port: 'm', value: 'x' }] : undefined);
    states.push({ id: `s${i}`, name: `S${i}`, outer, entry: set('entry'), during: set('during'), exit: set('exit') });
  }
  for (const s of states) {
    const inside = states.filter((x) => x.outer === s.id);
    if (inside.length) s.start = of(inside).id;
  }
  // A third of them starts at a state around the one where it ends. Each sort has its own numbers, so that many numbers are there twice.
  const around = (id: string): string[] => { const { outer } = states.find((s) => s.id === id)!; return outer ? [outer, ...around(outer)] : []; };
  const used = new Map<string, number>();
  const transitions = Array.from({ length: below(16) }, (_, i) => {
    const to = of(states).id;
    const from = below(3) ? of(states).id : of([to, ...around(to)]);
    const sort = `${from} ${around(to).includes(from)}`;
    used.set(sort, (used.get(sort) ?? 0) + 1);
    return { id: `t${i}`, from, to, condition: of(CONDITIONS), order: used.get(sort)! };
  });
  const port = (name: string, direction: 'in' | 'out', type: string) => ({ name, direction, type });
  return { ports: [port('a', 'in', 'boolean'), port('b', 'in', 'boolean'), port('x', 'in', 'float32'), port('y', 'in', 'float32'), port('n', 'out', 'int32'), port('m', 'out', 'float32')], states, transitions, start: of(states.filter((s) => !s.outer)).id };
}

const freeze = <T>(value: T): T => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze); } return value; };

it('there is always exactly one active leaf, counters belong to active states only, and the order of lists changes nothing', () => {
  let moved = 0, nested = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed);
    const chart = freeze(randomChart(r));
    const other = shuffled(chart, seed);
    expect(chartFaults(chart, 0.1).filter((f) => f.stops), `seed ${seed}`).toEqual([]);
    expect(chartFaults(other, 0.1), `seed ${seed}`).toEqual(chartFaults(chart, 0.1));
    const byId = new Map(chart.states.map((s) => [s.id, s]));
    const isLeaf = (id: string) => !chart.states.some((s) => s.outer === id);
    let state = startChart(chart);
    for (let k = 1; k <= 60; k++) {
      const inputs: PortValues = { a: r.below(4) > 0, b: r.below(3) === 0, x: r.of([1, 3, 4, NaN]), y: r.of([2, 4, NaN]) };
      const before = state;
      // Everything is frozen, so a change in place would throw.
      state = freeze(stepChart(chart, before, freeze(inputs), 0.1).memory);
      const where = `seed ${seed}, step ${k}`;
      const { active } = state;
      expect(active.filter(isLeaf), where).toHaveLength(1);
      // The others are the states that the leaf is inside, and no more.
      const path: string[] = [];
      for (let at = byId.get(active.find(isLeaf)!); at; at = at.outer ? byId.get(at.outer) : undefined) path.unshift(at.id);
      expect(active, where).toEqual(path);
      expect(Object.keys(state.since).sort(), where).toEqual([...active].sort());
      expect(Object.keys(state.held).sort(), where).toEqual(chart.transitions.filter((t) => active.includes(t.from) && t.condition!.includes('duration')).map((t) => t.id).sort());
      // A condition cannot have been true for longer than its state has been active. Its first true step is 1, and the step that enters is 0.
      for (const t of chart.transitions) for (const n of state.held[t.id] ?? []) expect(n, where).toBeLessThanOrEqual(state.since[t.from] + 1);
      expect(stepChart(other, before, inputs, 0.1).memory, where).toEqual(state);
      if (before.active.length && before.active.at(-1) !== active.at(-1)) moved++;
      if (active.length > 2) nested++;
    }
  }
  // The charts do something.
  expect(moved).toBeGreaterThan(1000);
  expect(nested).toBeGreaterThan(1000);
});

it('a second interpreter, which looks back instead of counting, gives the same states and out ports', () => {
  // dt is 0.1 s or 0.03 s. All times in CONDITIONS are whole milliseconds, so a time is ms / dt in whole numbers.
  let moved = 0, inner = 0;
  for (let seed = 1001; seed <= 1400; seed++) {
    const r = random(seed);
    const chart = randomChart(r);
    const dt = r.of([100, 30]);
    const rows = Array.from({ length: 80 }, (): PortValues => ({ a: r.below(8) > 0, b: r.below(3) === 0, x: r.of([1, 3, 4, 5, NaN]), y: r.of([2, 4, NaN]) }));
    const first = run(chart, rows, dt / 1000).map(({ active, outputs }) => ({ active, outputs }));
    expect(first, `seed ${seed}`).toEqual(secondRun(chart, rows, (seconds) => [Math.round(seconds * 1000), dt]));
    const tree = stateTree(chart);
    // Inner transitions whose two ends were active together.
    inner += chart.transitions.filter((t) => isInner(tree, t) && first.some((s) => s.active.includes(t.from) && s.active.includes(t.to))).length;
    first.forEach((s, k) => { if (k && s.active.at(-1) !== first[k - 1].active.at(-1)) moved++; });
  }
  expect(moved).toBeGreaterThan(1000);
  expect(inner).toBeGreaterThan(100);
});
