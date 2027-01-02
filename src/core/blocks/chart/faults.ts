import { MAX_STEPS, stepsOf } from '../steps';
import { isTimed, parts, readValue, RESERVED, type Condition } from './condition';
import { actionUnitProblems, unitProblems, valueProblems } from './conditionTypes';
import { parseCondition } from './parse';
import { inOrder, isInner, staysIn, stateTree, type StateTree } from './tree';
import type { Chart, ChartAction, ChartPort, ChartState, ChartTransition } from './types';
import { firstValue, isUntyped, NO_TYPE } from './values';

/** What is wrong with a chart. One cause gives one fault. checks/charts.ts makes findings of them. */

export type ChartFaultKind =
  | 'no-state' | 'same-id' | 'same-name' | 'port-name' | 'reserved-name' | 'port-type' | 'outer' | 'no-default' | 'wrong-default' | 'transition-end'
  | 'same-order' | 'wrong-order' | 'condition' | 'action' | 'never-assigned' | 'unreachable' | 'no-rate' | 'wrong-rate' | 'time-too-long'
  | 'first-value' | 'old-unit' | 'enters-again' | 'never-taken';

export interface ChartFault {
  kind: ChartFaultKind;
  /** The IDs of the states, transitions or ports that it is about. */
  about: string[];
  text: string;
  /** The chart has no clear meaning with it, so the interpreter refuses to run it. */
  stops: boolean;
}

/** The chart runs with these, and a person can want it so. */
export const CHART_WARNINGS: readonly ChartFaultKind[] = ['unreachable', 'enters-again', 'never-taken', 'never-assigned'];

/** As C++ allows it. Names with two underscores at the start belong to the compiler. */
const NAME = /^(?!__)[A-Za-z_]\w*$/;

const repeated = (names: string[]) => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];

/** @param dt The step time of the block in seconds, or nothing when the block has no rate. */
export function chartFaults(given: Chart, dt: number | undefined): ChartFault[] {
  const chart = inOrder(given);
  const found: ChartFault[] = [];
  const add = (kind: ChartFaultKind, about: string[], text: string, stops = true) => { found.push({ kind, about, text, stops }); };
  const tree = stateTree(chart);
  const nameOf = (id: string) => { const s = tree.byId.get(id); return s ? `"${s.name}"` : 'a state that is gone'; };

  // A state that is there twice has its actions twice. That is not said as well.
  const twins = repeated(chart.states.map((s) => s.id));
  for (const id of repeated([...chart.ports, ...chart.states, ...chart.transitions, ...chart.states.filter((s, i) => !twins.includes(s.id) || chart.states.findIndex((x) => x.id === s.id) === i).flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])])].map((x) => x.id))) add('same-id', [id], `Two parts of the chart have the ID ${id}. Each needs its own.`);
  // With an ID that means two things, nothing else can be said for certain.
  if (found.length) return found;
  ports(chart.ports, add);
  // A name that two ports have is said once, and not of each condition and action that uses it.
  const twice = repeated(chart.ports.map((x) => x.name));
  const usable = chart.ports.map((x) => (twice.includes(x.name) ? { ...x, type: NO_TYPE } : x));
  const outerOf = (id: string) => tree.byId.get(id)?.outer;
  const inCircle = new Set<string>();
  for (const s of chart.states) {
    const path = tree.path(s.id);
    if (s.outer !== undefined && !tree.byId.has(s.outer)) add('outer', [s.id], `State ${nameOf(s.id)} is inside a state that is gone. Move it to where it belongs.`);
    // The path of a state in a circle begins at the state that is directly inside it, and holds the whole circle.
    else if (outerOf(path[0]) === s.id && !inCircle.has(s.id)) {
      for (const id of path) inCircle.add(id);
      add('outer', [...path].sort(), path.length === 1 ? `State ${nameOf(s.id)} is inside itself. Move it to where it belongs.` : `The states ${[...path].sort().map(nameOf).join(' and ')} are inside each other, in a circle. Move one of them to where it belongs.`);
    }
  }
  for (const inside of [undefined, ...chart.states.map((s) => s.id)]) {
    const children = tree.children(inside);
    for (const name of repeated(children.map((s) => s.name))) add('same-name', children.filter((s) => s.name === name).map((s) => s.id), `Two states at the same level have the name "${name}". Give each its own name.`, false);
  }

  // All else, such as transitions without ends, follows from that.
  if (!chart.states.length) { add('no-state', [], 'The chart has no state. Draw one.'); return found; }
  // A state in the wrong place is not missed a second time at the place where it was.
  if (!found.some((f) => f.kind === 'outer')) defaultOf(undefined, chart.start, 'The top level of the chart');
  for (const s of chart.states) if (!inCircle.has(s.id)) defaultOf(s.id, s.start, `State ${nameOf(s.id)}`);
  function defaultOf(id: string | undefined, start: string | undefined, where: string) {
    const children = tree.children(id);
    const about = id === undefined ? [] : [id];
    if (start === undefined) { if (children.length) add('no-default', about, `${where} has states inside and no default transition. Say which of them is first.`); return; }
    // Of a state that is in the wrong place, only that is said.
    if (!children.some((s) => s.id === start) && !found.some((f) => f.kind === 'outer' && f.about.includes(start))) add('wrong-default', about, `The default transition of ${id === undefined ? 'the top level' : `state ${nameOf(id)}`} does not lead to a state directly inside it. Choose one of those.`);
  }

  // The interpreter refuses such a step time for every chart (R22), so it is said once and not for each time.
  const wrongRate = dt !== undefined && !(dt > 0 && Number.isFinite(dt));
  if (wrongRate) add('wrong-rate', [], `The step time of the block is ${dt} s. It must be a number above 0. Give the block another rate.`);

  const waiting: string[] = [];
  for (const t of chart.transitions) {
    const label = `The transition from ${nameOf(t.from)} to ${nameOf(t.to)}`;
    if (!tree.byId.has(t.from) || !tree.byId.has(t.to)) add('transition-end', [t.id], `${label} needs a state at both ends. Draw it again, or remove it.`);
    if (!Number.isInteger(t.order) || t.order < 1) add('wrong-order', [t.id], `${label} needs a whole number of 1 or more as its order, not ${t.order}.`);
    const read = parseCondition(t.condition, usable);
    if ('problems' in read) { add('condition', [t.id], `${label} has a wrong condition. ${read.problems.join(' ')}`); continue; }
    const units = unitProblems(read.value, t.units, usable);
    if (units.length) add('old-unit', [t.id], `${label} has a number for another unit. ${units.join(' ')}`);
    const how = lasts(read.value);
    if (isInner(tree, t) && (how === 'always' || how === 'once true')) add('enters-again', [t.id], `${label} is an inner transition, and its condition ${how === 'always' ? 'is always true' : 'stays true after its time'}. So ${nameOf(t.to)} is left and entered again at every step at which no other transition comes first, and no transition of the states inside ${nameOf(t.from)} is looked at. Most often a transition between the states inside is meant.`, false);
    if (!isTimed(read.value) || wrongRate) continue;
    if (dt === undefined) { waiting.push(t.id); continue; }
    const longest = parts(read.value).reduce((most, c) => (c.kind === 'duration' || c.kind === 'after' ? Math.max(most, c.seconds) : most), 0);
    if (stepsOf(longest, dt) > MAX_STEPS) add('time-too-long', [t.id], `${label} waits for ${longest} s. That is more than ${MAX_STEPS} steps of ${dt} s. Use a shorter time or a lower rate.`);
  }
  if (!found.some((f) => f.kind === 'outer')) for (const { first, never } of neverTaken(chart, tree, usable)) {
    const name = (t: ChartTransition) => `from ${nameOf(t.from)} to ${nameOf(t.to)}`;
    const rest = never.length > 3 ? ` and ${never.length - 2} more` : '';
    const those = never.slice(0, rest ? 2 : 3).map((t) => `the one ${name(t)}`);
    const named = rest ? those.join(', ') + rest : those.join(' and ');
    add('never-taken', [first.id, ...never.map((t) => t.id)], `The transition ${name(first)} is always true and is looked at before ${named}. So ${never.length === 1 ? 'that one is' : 'those are'} never taken. Give the first one a condition${never.every((t) => t.from === first.from && isInner(tree, t) === isInner(tree, first)) ? ', or put it last' : ''}.`, false);
  }
  if (waiting.length) {
    const [only] = chart.transitions.filter((t) => t.id === waiting[0]);
    add('no-rate', waiting, `${waiting.length === 1 ? `The transition from ${nameOf(only.from)} to ${nameOf(only.to)} waits` : `${waiting.length} transitions wait`} for a time, but the block has no rate. Give the block a rate.`, false);
  }
  for (const s of chart.states) {
    // Those that leave the state are always looked at before the inner ones, so a number counts only among its own sort (R7).
    for (const inner of [false, true]) {
      const sort = chart.transitions.filter((t) => t.from === s.id && isInner(tree, t) === inner);
      for (const order of new Set(sort.map((t) => t.order))) {
        const same = sort.filter((t) => t.order === order);
        if (same.length > 1) add('same-order', same.map((t) => t.id), `${same.length} ${inner ? 'inner transitions of' : 'transitions that leave'} state ${nameOf(s.id)} have the order ${order}. Nothing says which one is first. Give each its own order.`);
      }
    }
  }

  const set = new Set<string>();
  for (const s of chart.states) {
    for (const [when, actions] of [['entry', s.entry], ['during', s.during], ['exit', s.exit]] as const) {
      // Of a port that is gone, or that has the name of another one, only that is said.
      for (const port of repeated((actions ?? []).map((a) => a.port))) if (!twice.includes(port) && chart.ports.some((x) => x.name === port)) add('action', [s.id], `The ${when} actions of state ${nameOf(s.id)} set "${port}" more than once. Nothing says which value is right. Keep one.`);
      for (const a of actions ?? []) {
        set.add(a.port);
        const label = `${when === 'during' ? 'A' : 'An'} ${when} action of state ${nameOf(s.id)}`;
        const { wrong, units } = actionProblems(a, usable);
        if (wrong.length) add('action', [s.id], `${label} is wrong. ${wrong.join(' ')}`);
        else for (const text of units) add('old-unit', [s.id], `${label} has a number for another unit. ${text}`);
      }
    }
  }
  for (const p of chart.ports) if (p.direction === 'out' && !set.has(p.name)) add('never-assigned', [p.id], `No state sets the out port "${p.name}". It keeps its first value for ever. Set it in a state, or remove the port.`, false);

  // Without a clear tree and default transitions, nobody can say what is reached.
  if (!found.some((f) => ['no-state', 'same-id', 'outer', 'no-default', 'wrong-default', 'transition-end'].includes(f.kind))) {
    const reached = reachable(chart, tree);
    for (const s of chart.states) if (!reached.has(s.id)) add('unreachable', [s.id], `No way leads to state ${nameOf(s.id)}. Draw a transition to it, or remove it.`, false);
  }
  return found;
}

function ports(all: ChartPort[], add: (kind: ChartFaultKind, about: string[], text: string) => void) {
  for (const name of repeated(all.map((p) => p.name))) add('port-name', all.filter((p) => p.name === name).map((p) => p.id), `Two ports have the name "${name}".`);
  for (const p of all) {
    const { id, name } = p;
    const first = p.direction === 'out' ? firstValue(p) : undefined;
    if (first && 'why' in first) add('first-value', [id], first.why);
    if (isUntyped(p)) add('port-type', [id], `Port "${name}" has ${p.type}.`);
    // No name in C++ can be true or false either, so that is said for every port.
    if (RESERVED.includes(name)) add(name === 'true' || name === 'false' ? 'port-name' : 'reserved-name', [id], `A port cannot have the name "${name}". It is a word of the conditions.`);
    else if (!NAME.test(name)) add('port-name', [id], `"${name}" cannot be the name of a port. Use letters, digits and _, and begin with a letter.`);
  }
}

function actionProblems({ port, value, unit }: ChartAction, all: ChartPort[]): { wrong: string[]; units: string[] } {
  const out = all.find((p) => p.name === port);
  // The ID of a port that is gone says nothing to a person.
  if (!out) return { wrong: [NAME.test(port) ? `The block has no port "${port}" that holds a value.` : 'It sets a port that is gone. Choose another one, or remove the action.'], units: [] };
  if (isUntyped(out)) return { wrong: [], units: [] };
  if (out.direction === 'in') return { wrong: [`"${port}" is an in port. A chart sets only out ports.`], units: [] };
  const read = readValue(value);
  if ('problem' in read) return { wrong: [read.problem.text], units: [] };
  return { wrong: valueProblems(read.value, out, all), units: actionUnitProblems(read.value, unit, out) };
}

/**
 * How long a condition stays true while its state is active, whatever the in ports are. 'once true': when the time of an after
 * is over it is true and never ends, as in after(2, sec) || a. 'depends' is every other one: whether an in port stays as it is,
 * nobody can say.
 */
function lasts(c: Condition): 'always' | 'never' | 'once true' | 'depends' {
  if (c.kind === 'boolean') return c.value ? 'always' : 'never';
  if (c.kind === 'after') return 'once true';
  if (c.kind === 'not') { const of = lasts(c.of); return of === 'always' ? 'never' : of === 'never' ? 'always' : 'depends'; }
  if (c.kind !== 'and' && c.kind !== 'or') return 'depends';
  const both = [lasts(c.left), lasts(c.right)];
  // The first that one of the two sides is, says it.
  return (c.kind === 'and' ? ['never', 'depends', 'once true'] as const : ['always', 'once true', 'depends'] as const).find((x) => both.includes(x)) ?? both[0];
}

/**
 * Each transition that is always true, with those that can never be taken because of it: the later ones of its state and sort, and
 * after one that leaves its state also the inner ones and all of the states inside (R5). One inner transition that is always true
 * keeps the states inside from being looked at too, which 'enters-again' says. Each is named once, with the outermost cause.
 */
function neverTaken(chart: Chart, tree: StateTree, ports: ChartPort[]): { first: ChartTransition; never: ChartTransition[] }[] {
  const from = new Map<string, ChartTransition[]>();
  for (const t of chart.transitions) if (tree.byId.has(t.from) && tree.byId.has(t.to)) from.set(t.from, [...(from.get(t.from) ?? []), t]);
  const always = (t: ChartTransition) => { const read = parseCondition(t.condition, ports); return 'value' in read && lasts(read.value) === 'always'; };
  const gone = new Set<string>();
  const out: { first: ChartTransition; never: ChartTransition[] }[] = [];
  for (const s of [...chart.states].sort((a, b) => tree.path(a.id).length - tree.path(b.id).length)) {
    for (const inner of [false, true]) {
      const first = (from.get(s.id) ?? []).filter((t) => !gone.has(t.id) && isInner(tree, t) === inner && always(t)).sort((a, b) => a.order - b.order)[0];
      if (!first) continue;
      const after = (t: ChartTransition) => (t.from === s.id ? (isInner(tree, t) === inner ? t.order > first.order : !inner) : !inner && tree.holds(s.id, t.from));
      const never = chart.transitions.filter((t) => from.get(t.from)?.includes(t) && !gone.has(t.id) && after(t));
      if (!never.length) continue;
      for (const t of never) gone.add(t.id);
      out.push({ first, never });
    }
  }
  return out;
}

/** The states that some way of transitions leads to. It does not look at whether a condition can ever be true. */
function reachable(chart: Chart, tree: StateTree): Set<string> {
  const reached = new Set<string>();
  const enter = (to: string, stays: string | undefined) => {
    const path = tree.path(to);
    for (const id of path.slice(stays === undefined ? 0 : path.indexOf(stays) + 1)) reached.add(id);
    for (let s: ChartState | undefined = tree.byId.get(to); s?.start !== undefined; s = tree.byId.get(s.start)) reached.add(s.start);
  };
  enter(chart.start!, undefined);
  for (let before = -1; before !== reached.size;) {
    before = reached.size;
    for (const t of chart.transitions) if (reached.has(t.from)) enter(t.to, staysIn(tree, t.from, t.to));
  }
  return reached;
}
