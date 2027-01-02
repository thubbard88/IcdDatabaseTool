import { once } from '../../once';
import type { Scalar, ValueType } from '../logic/basics';
import { holds, rounded } from '../logic/values';
import { MAX_STEPS, stepsOf, stepsPast } from '../steps';
import { compare } from './compare';
import { durationsIn, parts, readValue, type Condition, type Duration } from './condition';
import { chartFaults } from './faults';
import { parseCondition } from './parse';
import { isInner, staysIn, stateTree, type StateTree } from './tree';
import type { Chart, ChartAction } from './types';
import { firstValue, kindOf, typeName, valueIn, type Held } from './values';

/**
 * The reference interpreter of a chart: what the generated code (#446) has to do, step for step. The rules R1 to R31 are in
 * docs/design/software-blocks-charts.md, and test/blocks/chart/rules.test.ts has a test for each.
 */

/** An int64 and a uint64 are a bigint, every other number is a number. A value of an enumeration is its number. */
export type PortValue = Scalar;
export type PortValues = Record<string, PortValue>;

/** All that a chart remembers from one step to the next. Plain data, never changed in place. */
export interface ChartMemory {
  /** The active states as IDs, from the top level to the leaf. */
  active: string[];
  /** For each active state: how many steps ago it was entered. */
  since: Record<string, number>;
  /**
   * For each transition out of an active state: for each duration() in its text, at how many steps without a break its condition
   * has been true. 0 is false now. 1 is true for the first time, when no time has passed yet (R18).
   */
  held: Record<string, number[]>;
  /** Every out port, with the value that it has now. */
  outputs: PortValues;
}

interface ReadyTransition { id: string; to: string; inner: boolean; stays: string | undefined; condition: Condition; durations: Duration[] }

/** An in port, or a value that never changes, as the type of the port beside it holds it. */
type Given = { port: string } | { value: Scalar };

interface Ready {
  tree: StateTree;
  /** The transitions of each state, by their order. Those that leave it and the inner ones are told apart by `inner`. */
  out: Map<string, ReadyTransition[]>;
  gives: Map<ChartAction, Given>;
  /** What a comparison reads on each side. */
  sides: Map<Condition, Given>;
  /** What the out ports have before the first step. */
  first: PortValues;
  /** The longest time that a condition waits for, in seconds. */
  longest: number;
}

const ready = once((chart: Chart): Ready => {
  const wrong = chartFaults(chart, undefined).filter((f) => f.stops);
  if (wrong.length) throw new Error(`The chart cannot run. ${wrong.map((f) => f.text).join(' ')}`);
  const tree = stateTree(chart);
  // What cannot be read was refused above.
  const must = <T>(read: { value: T } | object): T => { if (!('value' in read)) throw new Error('The chart was not checked.'); return read.value as T; };
  const out = new Map(chart.states.map((s) => [s.id, chart.transitions.filter((t) => t.from === s.id).sort((a, b) => a.order - b.order).map((t): ReadyTransition => {
    const condition = must(parseCondition(t.condition, chart.ports));
    return { id: t.id, to: t.to, inner: isInner(tree, t), stays: staysIn(tree, t.from, t.to), condition, durations: durationsIn(condition) };
  })]));
  const byName = new Map(chart.ports.map((p) => [p.name, p]));
  const sure = (held: Held): Scalar => must<Scalar>(held);
  const sides = new Map<Condition, Given>();
  for (const c of [...out.values()].flat().flatMap((t) => parts(t.condition))) {
    if (c.kind !== 'compare') continue;
    for (const [side, other] of [[c.left, c.right], [c.right, c.left]]) {
      if (side.kind === 'name') sides.set(side, { port: side.name });
      else if ((side.kind === 'number' || side.kind === 'enum') && other.kind === 'name') sides.set(side, { value: sure(valueIn(side, byName.get(other.name)!)) });
    }
  }
  const actions = chart.states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]);
  const times = [...out.values()].flat().flatMap((t) => parts(t.condition)).map((c) => (c.kind === 'duration' || c.kind === 'after' ? c.seconds : 0));
  return {
    tree, out, sides, longest: times.reduce((a, b) => Math.max(a, b), 0),
    gives: new Map(actions.map((a): [ChartAction, Given] => { const v = must(readValue(a.value)); return [a, v.kind === 'name' ? { port: v.name } : { value: sure(valueIn(v, byName.get(a.port)!)) }]; })),
    first: Object.fromEntries(chart.ports.filter((p) => p.direction === 'out').map((p) => [p.name, sure(firstValue(p))])),
  };
});

/** The in ports at this step, checked: a wrong value here would show as a wrong transition much later. */
function readInputs(chart: Chart, given: Readonly<PortValues>): PortValues {
  const values: PortValues = {};
  for (const port of chart.ports) {
    const { name, type, direction } = port;
    // A port of another type is not read by any condition or action: faults.ts has refused that.
    if (direction === 'out' || !kindOf(port)) continue;
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    // R23: a float32 is rounded. A whole number has no -0.
    const held = typeof value !== 'number' ? value : type === 'float32' ? rounded(type, value) : type === 'float64' ? value : value + 0;
    const cut = typeof held === 'number' && !Number.isFinite(held) && Number.isFinite(value);
    if (cut || !holds(type as ValueType, held)) throw new Error(`The in port "${name}" is ${typeName(port)} and cannot be ${String(value)}.${type.endsWith('int64') && typeof value === 'number' ? ' It needs a bigint.' : ''}`);
    values[name] = held;
  }
  return values;
}

/** One more step. It stops above the longest time, so that it never runs over (R21). A duration needs one more: its first true step is 1. */
const more = (steps: number) => Math.min(steps + 1, MAX_STEPS + 2);

/** What a chart remembers before its first step: no state is active, and every out port has its first value (R16). */
export function startChart(chart: Chart): ChartMemory {
  return { active: [], since: {}, held: {}, outputs: { ...ready(chart).first } };
}

/**
 * One step of a chart.
 * @param before What startChart or the step before gave back.
 * @param dt The step time of the block in seconds. It has to be the same at every step.
 */
export function stepChart(chart: Chart, before: ChartMemory, inputs: Readonly<PortValues>, dt: number): { memory: ChartMemory; outputs: PortValues } {
  const { tree, out, sides, gives, longest } = ready(chart);
  // Refuses a wrong step time and a time of too many steps now, and not when a condition is first looked at.
  if (stepsOf(longest, dt) > MAX_STEPS) throw new RangeError(`${longest} s is more than ${MAX_STEPS} steps of ${dt} s.`);
  const now = readInputs(chart, inputs);
  const active = [...before.active];
  const since = { ...before.since };
  const held = { ...before.held };
  const outputs: PortValues = { ...before.outputs };

  const valueOf = (g: Given) => ('port' in g ? now[g.port] : g.value);
  const run = (actions: ChartAction[] = []) => {
    for (const a of actions) outputs[a.port] = valueOf(gives.get(a)!);
  };
  const enter = (id: string) => {
    active.push(id);
    since[id] = 0;
    for (const t of out.get(id)!) if (t.durations.length) held[t.id] = t.durations.map((d) => (isTrue(d.of) ? 1 : 0));
    run(tree.byId.get(id)!.entry);
  };
  const leave = (id: string) => {
    run(tree.byId.get(id)!.exit);
    active.pop();
    delete since[id];
    for (const t of out.get(id)!) delete held[t.id];
  };
  /** From outside in to the target, then on by the default transitions to a leaf (R3, R11). */
  const enterAll = (to: string, stays: string | undefined) => {
    const path = tree.path(to);
    path.slice(stays === undefined ? 0 : path.indexOf(stays) + 1).forEach(enter);
    for (let next = tree.byId.get(to)!.start; next !== undefined; next = tree.byId.get(next)!.start) enter(next);
  };

  const isTrue = (c: Condition, holds?: (d: Duration) => number, activeFor = 0): boolean => {
    const go = (x: Condition): boolean => isTrue(x, holds, activeFor);
    switch (c.kind) {
      case 'boolean': return c.value;
      case 'name': return now[c.name] as boolean;
      case 'not': return !go(c.of);
      case 'and': return go(c.left) && go(c.right);
      case 'or': return go(c.left) || go(c.right);
      case 'compare': return compare(c.op, valueOf(sides.get(c.left)!), valueOf(sides.get(c.right)!));
      case 'duration': {
        // The steps after the first true one. Times are above 0 (R22), so while the condition is false no time is reached.
        const passed = Math.max(0, holds!(c) - 1);
        const reached = c.op === '>=' || c.op === '<' ? passed >= stepsOf(c.seconds, dt) : passed >= stepsPast(c.seconds, dt);
        return c.op === '>=' || c.op === '>' ? reached : !reached;
      }
      case 'after': return activeFor >= stepsOf(c.seconds, dt);
      case 'number': case 'enum': throw new Error('A number is not a condition.');
    }
  };

  /** Takes the first true transition of one sort out of a state. Gives back whether there was one. */
  const take = (id: string, inner: boolean): boolean => {
    const taken = out.get(id)!.find((t) => t.inner === inner && isTrue(t.condition, (d) => held[t.id][t.durations.indexOf(d)], since[id]));
    if (!taken) return false;
    while (active.length && active.at(-1) !== taken.stays) leave(active.at(-1)!);
    enterAll(taken.to, taken.stays);
    return true;
  };

  if (!before.active.length) {
    enterAll(chart.start!, undefined);
  } else {
    // All counters first, whatever is looked at later (R18, R19).
    for (const id of active) {
      since[id] = more(since[id]);
      for (const t of out.get(id)!) if (t.durations.length) held[t.id] = t.durations.map((d, i) => (isTrue(d.of) ? more(held[t.id][i]) : 0));
    }
    // From the outermost state to the leaf. The first transition that is taken ends the step (R5, R6, R10).
    for (const id of before.active) {
      if (take(id, false)) break;
      run(tree.byId.get(id)!.during);
      if (take(id, true)) break;
    }
  }
  return { memory: { active, since, held, outputs }, outputs: { ...outputs } };
}
