// @vitest-environment node
import { expect, it } from 'vitest';
import { chartFaults } from '../../../src/core/blocks/chart/faults';
import type { PortValues } from '../../../src/core/blocks/chart/step';
import type { Chart, ChartPort, ChartState } from '../../../src/core/blocks/chart/types';
import { MODE, random, run, shuffled } from './charts';
import { runByRules, written, type Term } from './second';

type Random = ReturnType<typeof random>;

/** 2 to the power of 53 and its neighbours: the nearest float64 is the same for two of them. */
const BIG = [9007199254740991n, 9007199254740992n, 9007199254740993n];

function randomTerm({ below, of }: Random, depth = 2, timed = true): Term {
  const inside = () => randomTerm({ below, of }, depth - 1, timed);
  const kind = below(depth ? 9 : 4);
  if (kind < 2) return { is: 'port', port: of(['a', 'b']) };
  if (kind < 4 && below(3) === 0) return { is: 'compare', port: 'big', sign: of(['<', '<=', '>', '>=', '==', '!='] as const), with: of(BIG) };
  if (kind < 4 && below(3) === 0) return { is: 'compare', port: 'mode', sign: of(['==', '!='] as const), with: of(['mode2', ...MODE.values.map(({ name, number }) => ({ name: `Mode::${name}`, number: Number(number) }))]) };
  if (kind < 4) return { is: 'compare', port: of(['x', 'y']), sign: of(['<', '<=', '>', '>=', '==', '!='] as const), with: of(['x', 'y', 0.1, 3, 4]) };
  if (kind === 4) return { is: 'not', of: inside() };
  if (kind === 5) return { is: of(['and', 'or'] as const), of: [inside(), inside()] };
  const time = of([{ time: 0.1, unit: 'sec' }, { time: 0.6, unit: 'sec' }, { time: 210, unit: 'msec' }, { time: 300, unit: 'msec' }, { time: 1, unit: 'usec' }] as const);
  if (!timed) return { is: 'port', port: 'a' };
  if (kind === 6) return { is: 'after', ...time };
  return { is: 'duration', of: randomTerm({ below, of }, 1, false), sign: of(['<', '<=', '>', '>='] as const), ...time };
}

/** Each action list has an out port of its own, which gets the number of the step, and sets one that all share. So each run of an action and the order show. */
function randomChart(r: Random): { chart: Chart; terms: Record<string, Term | undefined> } {
  const { below, of } = r;
  const ports: ChartPort[] = [['a', 'boolean'], ['b', 'boolean'], ['x', 'float32'], ['y', 'float32'], ['n', 'int32']].map(([name, type]) => ({ id: `P-${name}`, name, direction: 'in', type }));
  ports.push({ id: 'P-big', name: 'big', direction: 'in', type: 'uint64' });
  for (const name of ['mode', 'mode2']) ports.push({ id: `P-${name}`, name, direction: 'in', type: 'uint8', enumeration: MODE });
  const shared = ['last0', 'last1', 'last2'];
  for (const name of shared) ports.push({ id: `P-${name}`, name, direction: 'out', type: 'int32' });
  const states: ChartState[] = [];
  const count = 4 + below(7);
  for (let i = 0; i < count; i++) {
    const list = (when: string, k: number) => {
      if (below(4) === 0) return undefined;
      const own = `${when}${i}`;
      ports.push({ id: `P-${own}`, name: own, direction: 'out', type: 'int32' });
      return [{ id: `${own}-1`, port: own, value: 'n' }, { id: `${own}-2`, port: of(shared), value: String(i * 3 + k + 1) }];
    };
    // The first three are inside each other.
    const outer = i === 0 ? undefined : i < 3 ? `s${i - 1}` : below(5) ? of(states).id : undefined;
    states.push({ id: `s${i}`, name: `S${i}`, outer, entry: list('entry', 0), during: list('during', 1), exit: list('exit', 2) });
  }
  for (const s of states) { const inside = states.filter((x) => x.outer === s.id); if (inside.length) s.start = of(inside).id; }
  const around = (id: string): string[] => { const { outer } = states.find((s) => s.id === id)!; return outer ? [outer, ...around(outer)] : []; };
  const terms: Record<string, Term | undefined> = {};
  const used = new Map<string, number>();
  const transitions = Array.from({ length: 4 + below(14) }, (_, i) => {
    const one = of(states).id, other = of(around(one).length ? around(one) : [one]);
    const [from, to] = of([[of(states).id, one], [of(states).id, one], [other, one], [one, other], [one, one]].slice(0, below(4) ? 4 : 5));
    const sort = `${from} ${around(to).includes(from)}`;
    used.set(sort, (used.get(sort) ?? 0) + 1);
    const term = (terms[`t${i}`] = below(25) ? randomTerm(r) : undefined);
    return { id: `t${i}`, from, to, condition: term && written(term), order: used.get(sort)! };
  });
  return { chart: { ports, states, transitions, start: of(states.filter((s) => !s.outer)).id }, terms };
}

it('an interpreter written from the rules alone gives the same states and out ports', () => {
  const seen = { left: 0, itself: 0, outwards: 0, inner: 0, again: 0, deep: 0, sameNumber: 0, timed: 0, big: 0, named: 0 };
  for (let seed = 1; seed <= 1000; seed++) {
    const r = random(seed);
    const { chart, terms } = randomChart(r);
    const dt = r.of([100_000, 30_000, 70_000]);
    expect(chartFaults(chart, dt / 1e6).filter((f) => f.stops), `seed ${seed}`).toEqual([]);
    const rows = Array.from({ length: 60 }, (_, i): PortValues => ({ a: r.below(6) > 0, b: r.below(4) === 0, x: r.of([0.1, 3, 4, NaN]), y: r.of([0.1, 3, 4, NaN]), n: i + 1, big: r.of(BIG), mode: r.of([1, 2, 200, 7]), mode2: r.of([1, 2]) }));
    const rules = runByRules(chart, terms, rows, dt);
    expect(run(shuffled(chart, seed), rows, dt / 1e6).map(({ active, outputs }) => ({ active, outputs })), `seed ${seed}`).toEqual(rules.map(({ active, outputs }) => ({ active, outputs })));
    const around = (id: string): string[] => { const { outer } = chart.states.find((s) => s.id === id)!; return outer ? [outer, ...around(outer)] : []; };
    rules.forEach(({ taken }, k) => {
      const t = chart.transitions.find((x) => x.id === taken);
      if (!t) return;
      const inner = around(t.to).includes(t.from);
      seen[inner ? 'inner' : t.from === t.to ? 'itself' : around(t.from).includes(t.to) ? 'outwards' : 'left']++;
      if (inner && rules[k - 1].active.includes(t.to)) seen.again++;
      if (inner && around(t.to).indexOf(t.from) > 0) seen.deep++;
      if (chart.transitions.some((o) => o.from === t.from && o.order === t.order && around(o.to).includes(o.from) !== inner)) seen.sameNumber++;
      if (/after|duration/.test(t.condition ?? '')) seen.timed++;
      if (/big/.test(t.condition ?? '')) seen.big++;
      if (/Mode::/.test(t.condition ?? '')) seen.named++;
    });
  }
  // The charts do something of each sort.
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(500);
});
