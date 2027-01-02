import { once } from '../../once';
import { fits } from '../../units';
import { MAX_STEPS, stepsToPass, stepsToReach } from '../steps';
import { compare, NAN_RULE, type NanRule } from './compare';
import { durationsIn, parseCondition, parseValue, parts, type Condition, type Duration, type Value } from './condition';
import { isBoolean } from './conditionTypes';
import { chartFindings } from './findings';
import { staysIn, stateTree, type StateTree } from './tree';
import type { Chart, ChartAction, ChartPort } from './types';

/**
 * The reference interpreter of a chart: what the generated code (#446) has to do, step for step. The rules R1 to R29 are in
 * docs/design/software-blocks-charts.md, and test/blocks/chart/rules.test.ts has a test for each.
 */

export type PortValue = number | boolean;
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

interface ReadyTransition { id: string; to: string; stays: string | undefined; condition: Condition; durations: Duration[] }

interface Ready {
  tree: StateTree;
  ports: Map<string, ChartPort>;
  /** The transitions out of each state, in the order of their priority. */
  out: Map<string, ReadyTransition[]>;
  values: Map<ChartAction, Value>;
  /** The longest time that a condition waits for, in seconds. */
  longest: number;
}

const ready = once((chart: Chart): Ready => {
  const wrong = chartFindings(chart, undefined).filter((f) => f.stops);
  if (wrong.length) throw new Error(`The chart cannot run. ${wrong.map((f) => f.text).join(' ')}`);
  const tree = stateTree(chart);
  const must = <T>(read: { value: T } | { problem: { text: string } }): T => { if ('problem' in read) throw new Error(read.problem.text); return read.value; };
  const out = new Map(chart.states.map((s) => [s.id, chart.transitions.filter((t) => t.from === s.id).sort((a, b) => a.priority - b.priority).map((t): ReadyTransition => {
    const condition = must(parseCondition(t.condition));
    return { id: t.id, to: t.to, stays: staysIn(tree, t.from, t.to), condition, durations: durationsIn(condition) };
  })]));
  const actions = chart.states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])]);
  const times = [...out.values()].flat().flatMap((t) => parts(t.condition)).map((c) => (c.kind === 'duration' || c.kind === 'after' ? c.seconds : 0));
  return {
    tree, ports: new Map(chart.ports.map((p) => [p.name, p])), out, longest: times.reduce((a, b) => Math.max(a, b), 0),
    values: new Map(actions.map((a) => [a, must(parseValue(a.value))])),
  };
});

/** R23: a number as the type holds it. float32 rounds, and a whole number has no -0. */
const asType = (type: string | undefined, value: number) => (type === 'float32' ? Math.fround(value) : type?.includes('int') ? value + 0 : value);

/** Whether a port of this type can hold the number. Only float32 and float64 hold NaN and infinity. */
const canHold = (type: string, value: number) => (type.startsWith('float') && !Number.isFinite(value)) || ((type.startsWith('float') || Number.isSafeInteger(value)) && fits(type, value, value) === 'fits');

/** The in ports at this step, checked: a wrong value here would show as a wrong transition much later. */
function readInputs(chart: Chart, given: Readonly<PortValues>): PortValues {
  const values: PortValues = {};
  for (const { name, type, direction } of chart.ports) {
    if (direction === 'out') continue;
    const value = Object.hasOwn(given, name) ? given[name] : undefined;
    const good = isBoolean(type) ? typeof value === 'boolean' : typeof value === 'number' && canHold(type, value);
    // A port of another type is not read by any condition or action: findings.ts has refused that.
    if (good) values[name] = typeof value === 'number' ? asType(type, value) : value!;
    else if (isBoolean(type) || /^(u?int|float)\d+$/.test(type)) throw new Error(`The in port "${name}" is ${type} and cannot be ${String(value)}.`);
  }
  return values;
}

/** One more step. It stops above the longest time, so that it never runs over (R21). A duration needs one more: its first true step is 1. */
const more = (steps: number) => Math.min(steps + 1, MAX_STEPS + 2);

/**
 * One step of a chart.
 * @param before What the step before gave back, or nothing for the first step.
 * @param dt The step time of the block in seconds. It has to be the same at every step.
 * @param nan Only for tests of the open question about NaN.
 */
export function step(chart: Chart, before: ChartMemory | undefined, inputs: Readonly<PortValues>, dt: number, nan: NanRule = NAN_RULE): { state: ChartMemory; outputs: PortValues } {
  const { tree, ports, out, values, longest } = ready(chart);
  // Refuses a wrong step time and a time of too many steps now, and not when a condition is first looked at.
  if (stepsToReach(longest, dt) > MAX_STEPS) throw new RangeError(`${longest} s is more than ${MAX_STEPS} steps of ${dt} s.`);
  const now = readInputs(chart, inputs);
  const active = [...(before?.active ?? [])];
  const since = { ...before?.since };
  const held = { ...before?.held };
  const outputs: PortValues = before ? { ...before.outputs } : Object.fromEntries(chart.ports.filter((p) => p.direction === 'out').map((p) => [p.name, isBoolean(p.type) ? false : 0]));

  const run = (actions: ChartAction[] = []) => {
    for (const a of actions) {
      const v = values.get(a)!;
      outputs[a.port] = v.kind === 'port' ? now[v.name] : v.kind === 'number' ? asType(ports.get(a.port)!.type, v.value) : v.value;
    }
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
      case 'port': return now[c.name] as boolean;
      case 'not': return !go(c.of);
      case 'and': return go(c.left) && go(c.right);
      case 'or': return go(c.left) || go(c.right);
      case 'compare': {
        const type = [c.left, c.right].map((x) => x.kind === 'port' && ports.get(x.name)!.type).find(Boolean) || undefined;
        const number = (x: Condition) => (x.kind === 'port' ? now[x.name] as number : asType(type, (x as Extract<Value, { kind: 'number' }>).value));
        return compare(c.op, number(c.left), number(c.right), nan);
      }
      case 'duration': {
        // The steps after the first true one. Times are above 0 (R22), so while the condition is false no time is reached.
        const passed = Math.max(0, holds!(c) - 1);
        const reached = c.op === '>=' || c.op === '<' ? passed >= stepsToReach(c.seconds, dt) : passed >= stepsToPass(c.seconds, dt);
        return c.op === '>=' || c.op === '>' ? reached : !reached;
      }
      case 'after': return activeFor >= stepsToReach(c.seconds, dt);
      case 'number': throw new Error('A number is not a condition.');
    }
  };

  if (!before) {
    enterAll(chart.start!, undefined);
  } else {
    // All counters first, whatever is looked at later (R18, R19).
    for (const id of active) {
      since[id] = more(since[id]);
      for (const t of out.get(id)!) if (t.durations.length) held[t.id] = t.durations.map((d, i) => (isTrue(d.of) ? more(held[t.id][i]) : 0));
    }
    for (const id of [...active]) {
      const taken = out.get(id)!.find((t) => isTrue(t.condition, (d) => held[t.id][t.durations.indexOf(d)], since[id]));
      if (!taken) { run(tree.byId.get(id)!.during); continue; }
      while (active.length && active.at(-1) !== taken.stays) leave(active.at(-1)!);
      enterAll(taken.to, taken.stays);
      break;
    }
  }
  return { state: { active, since, held, outputs }, outputs: { ...outputs } };
}
