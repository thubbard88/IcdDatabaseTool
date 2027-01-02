import { MAX_STEPS, stepsOf } from '../steps';
import { isTimed, parts, readValue, RESERVED, type Condition } from './condition';
import { actionUnitProblems, unitProblems, valueProblems } from './conditionTypes';
import { parseCondition } from './parse';
import { inOrder, isInner, staysIn, stateTree, type StateTree } from './tree';
import type { Chart, ChartAction, ChartPort, ChartState } from './types';
import { firstValue } from './values';

/** What is wrong with a chart. A pure function: it is not in Checks yet. */

export type ChartFaultKind =
  | 'no-state' | 'same-id' | 'same-name' | 'port-name' | 'outer' | 'no-default' | 'wrong-default' | 'transition-end'
  | 'same-order' | 'wrong-order' | 'condition' | 'action' | 'never-assigned' | 'unreachable' | 'no-rate' | 'wrong-rate' | 'time-too-long'
  | 'first-value' | 'old-unit' | 'enters-again';

export interface ChartFault {
  kind: ChartFaultKind;
  /** The IDs of the states, transitions or ports that it is about. */
  about: string[];
  text: string;
  /** The chart has no clear meaning with it, so the interpreter refuses to run it. */
  stops: boolean;
}

/** As C++ allows it. Names with two underscores at the start belong to the compiler. */
const NAME = /^(?!__)[A-Za-z_]\w*$/;

const repeated = (names: string[]) => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];

/** @param dt The step time of the block in seconds, or nothing when the block has no rate. */
export function chartFaults(given: Chart, dt: number | undefined): ChartFault[] {
  const chart = inOrder(given);
  const found: ChartFault[] = [];
  const add = (kind: ChartFaultKind, about: string[], text: string, stops = true) => { found.push({ kind, about, text, stops }); };
  const tree = stateTree(chart);
  const nameOf = (id: string) => `"${tree.byId.get(id)?.name ?? id}"`;

  for (const id of repeated([...chart.ports, ...chart.states, ...chart.transitions, ...chart.states.flatMap((s) => [...(s.entry ?? []), ...(s.during ?? []), ...(s.exit ?? [])])].map((x) => x.id))) add('same-id', [id], `Two parts of the chart have the ID ${id}.`);
  ports(chart.ports, add);
  const outerOf = (id: string) => tree.byId.get(id)?.outer;
  for (const s of chart.states) {
    // The path of a state in a circle begins at a state that is inside another one of the chart.
    const above = outerOf(tree.path(s.id)[0]);
    if (s.outer !== undefined && !tree.byId.has(s.outer)) add('outer', [s.id], `State ${nameOf(s.id)} is inside a state that is not in the chart.`);
    else if (above !== undefined && tree.byId.has(above)) add('outer', [s.id], `State ${nameOf(s.id)} is inside itself.`);
  }
  for (const inside of [undefined, ...chart.states.map((s) => s.id)]) {
    const children = tree.children(inside);
    for (const name of repeated(children.map((s) => s.name))) add('same-name', children.filter((s) => s.name === name).map((s) => s.id), `Two states at the same level have the name "${name}".`, false);
  }

  if (!chart.states.length) add('no-state', [], 'The chart has no state.');
  else defaultOf(undefined, chart.start, 'The top level of the chart');
  for (const s of chart.states) defaultOf(s.id, s.start, `State ${nameOf(s.id)}`);
  function defaultOf(id: string | undefined, start: string | undefined, where: string) {
    const children = tree.children(id);
    const about = id === undefined ? [] : [id];
    if (start === undefined) { if (children.length) add('no-default', about, `${where} has states inside and no default transition. Say which of them is first.`); return; }
    if (!children.some((s) => s.id === start)) add('wrong-default', about, `The default transition of ${id === undefined ? 'the top level' : `state ${nameOf(id)}`} does not lead to a state directly inside it.`);
  }

  // The interpreter refuses such a step time for every chart (R22), so it is said once and not for each time.
  const wrongRate = dt !== undefined && !(dt > 0 && Number.isFinite(dt));
  if (wrongRate) add('wrong-rate', [], `The step time of the block is ${dt} s. It must be a number above 0. Give the block another rate.`);

  for (const t of chart.transitions) {
    const label = `The transition from ${nameOf(t.from)} to ${nameOf(t.to)}`;
    if (!tree.byId.has(t.from) || !tree.byId.has(t.to)) add('transition-end', [t.id], `${label} starts or ends at a state that is not in the chart.`);
    if (!Number.isInteger(t.order) || t.order < 1) add('wrong-order', [t.id], `${label} needs a whole number of 1 or more as its order, not ${t.order}.`);
    const read = parseCondition(t.condition, chart.ports);
    if ('problems' in read) { for (const text of read.problems) add('condition', [t.id], `${label} has a wrong condition. ${text}`); continue; }
    for (const text of unitProblems(read.value, t.units, chart.ports)) add('old-unit', [t.id], `${label} has a number for another unit. ${text}`);
    const how = lasts(read.value);
    if (isInner(tree, t) && (how === 'always' || how === 'once true')) add('enters-again', [t.id], `${label} is an inner transition, and its condition ${how === 'always' ? 'is always true' : 'stays true after its time'}. So ${nameOf(t.to)} is left and entered again at every step at which no other transition comes first, and no transition of the states inside ${nameOf(t.from)} is looked at. Most often a transition between the states inside is meant.`, false);
    if (!isTimed(read.value) || wrongRate) continue;
    if (dt === undefined) { add('no-rate', [t.id], `${label} waits for a time, but the block has no rate. Give the block a rate.`, false); continue; }
    for (const c of parts(read.value)) if ((c.kind === 'duration' || c.kind === 'after') && stepsOf(c.seconds, dt) > MAX_STEPS) add('time-too-long', [t.id], `${label} waits for ${c.seconds} s. That is more than ${MAX_STEPS} steps of ${dt} s.`);
  }
  for (const s of chart.states) {
    // Those that leave the state are always looked at before the inner ones, so a number counts only among its own sort (R7).
    for (const inner of [false, true]) {
      const sort = chart.transitions.filter((t) => t.from === s.id && isInner(tree, t) === inner);
      for (const order of new Set(sort.map((t) => t.order))) {
        const same = sort.filter((t) => t.order === order);
        if (same.length > 1) add('same-order', same.map((t) => t.id), `${same.length} ${inner ? 'inner transitions of' : 'transitions that leave'} state ${nameOf(s.id)} have the order ${order}. Nothing says which one is first.`);
      }
    }
  }

  const set = new Set<string>();
  for (const s of chart.states) {
    for (const [when, actions] of [['entry', s.entry], ['during', s.during], ['exit', s.exit]] as const) {
      for (const port of repeated((actions ?? []).map((a) => a.port))) add('action', [s.id], `The ${when} actions of state ${nameOf(s.id)} set "${port}" more than once. Nothing says which value is right.`);
      for (const a of actions ?? []) {
        set.add(a.port);
        const label = `${when === 'during' ? 'A' : 'An'} ${when} action of state ${nameOf(s.id)}`;
        const { wrong, units } = actionProblems(a, chart.ports);
        for (const text of wrong) add('action', [s.id], `${label} is wrong. ${text}`);
        for (const text of units) add('old-unit', [s.id], `${label} has a number for another unit. ${text}`);
      }
    }
  }
  for (const p of chart.ports) if (p.direction === 'out' && !set.has(p.name)) add('never-assigned', [p.id], `No state sets the out port "${p.name}". It keeps its first value for ever.`, false);

  // Without a clear tree and default transitions, nobody can say what is reached.
  if (!found.some((f) => ['no-state', 'same-id', 'outer', 'no-default', 'wrong-default', 'transition-end'].includes(f.kind))) {
    const reached = reachable(chart, tree);
    for (const s of chart.states) if (!reached.has(s.id)) add('unreachable', [s.id], `No way leads to state ${nameOf(s.id)}.`, false);
  }
  return found;
}

function ports(all: ChartPort[], add: (kind: ChartFaultKind, about: string[], text: string) => void) {
  for (const name of repeated(all.map((p) => p.name))) add('port-name', all.filter((p) => p.name === name).map((p) => p.id), `Two ports have the name "${name}".`);
  for (const p of all) {
    const { id, name } = p;
    const first = p.direction === 'out' ? firstValue(p) : undefined;
    if (first && 'why' in first) add('first-value', [id], first.why);
    if (RESERVED.includes(name)) add('port-name', [id], `A port cannot have the name "${name}". It is a word of the conditions.`);
    else if (!NAME.test(name)) add('port-name', [id], `"${name}" cannot be the name of a port. Use letters, digits and _, and begin with a letter.`);
  }
}

function actionProblems({ port, value, unit }: ChartAction, all: ChartPort[]): { wrong: string[]; units: string[] } {
  const out = all.find((p) => p.name === port);
  if (!out) return { wrong: [`The block has no port "${port}".`], units: [] };
  if (out.direction === 'in') return { wrong: [`"${port}" is an in port. A chart sets only out ports.`], units: [] };
  const read = readValue(value);
  if ('problem' in read) return { wrong: [read.problem.text], units: [] };
  return { wrong: valueProblems(read.value, out, all), units: actionUnitProblems(read.value, unit, out) };
}

/**
 * How long a condition stays true while its state is active, whatever the in ports are. 'once true': it waits with after, and
 * then never ends. 'depends' is every other one: whether an in port stays as it is, nobody can say.
 */
function lasts(c: Condition): 'always' | 'never' | 'once true' | 'depends' {
  if (c.kind === 'boolean') return c.value ? 'always' : 'never';
  if (c.kind === 'after') return 'once true';
  if (c.kind === 'not') { const of = lasts(c.of); return of === 'always' ? 'never' : of === 'never' ? 'always' : 'depends'; }
  if (c.kind !== 'and' && c.kind !== 'or') return 'depends';
  const both = [lasts(c.left), lasts(c.right)];
  // The first that one of the two sides is, says it.
  return ([c.kind === 'and' ? 'never' : 'always', 'depends', 'once true'] as const).find((x) => both.includes(x)) ?? both[0];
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
