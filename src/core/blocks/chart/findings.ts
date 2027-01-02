import { MAX_STEPS, stepsToReach } from '../steps';
import { isTimed, parseCondition, parseValue, parts, RESERVED } from './condition';
import { conditionProblems, valueProblems } from './conditionTypes';
import { inOrder, staysIn, stateTree, type StateTree } from './tree';
import type { Chart, ChartAction, ChartPort, ChartState } from './types';

/** What is wrong with a chart. A pure function: it is not in Checks yet. */

export type ChartFindingKind =
  | 'no-state' | 'same-id' | 'same-name' | 'port-name' | 'parent' | 'no-default' | 'wrong-default' | 'transition-end'
  | 'same-priority' | 'wrong-priority' | 'condition' | 'action' | 'never-assigned' | 'unreachable' | 'no-rate' | 'time-too-long';

export interface ChartFinding {
  kind: ChartFindingKind;
  /** The IDs of the states or transitions, or the names of the ports, that it is about. */
  about: string[];
  text: string;
  /** The chart has no clear meaning with it, so the interpreter refuses to run it. */
  stops: boolean;
}

/** As C++ allows it. Names with two underscores at the start belong to the compiler. */
const NAME = /^(?!__)[A-Za-z_]\w*$/;

const repeated = (names: string[]) => [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];

/** @param dt The step time of the block in seconds, or nothing when the block has no rate. */
export function chartFindings(given: Chart, dt: number | undefined): ChartFinding[] {
  const chart = inOrder(given);
  const found: ChartFinding[] = [];
  const add = (kind: ChartFindingKind, about: string[], text: string, stops = true) => { found.push({ kind, about, text, stops }); };
  const tree = stateTree(chart);
  const nameOf = (id: string) => `"${tree.byId.get(id)?.name ?? id}"`;

  for (const id of repeated([...chart.states, ...chart.transitions].map((x) => x.id))) add('same-id', [id], `Two parts of the chart have the ID ${id}.`);
  ports(chart.ports, add);
  const parentOf = (id: string) => tree.byId.get(id)?.parent;
  for (const s of chart.states) {
    // The path of a state in a circle begins at a state that has a parent in the chart.
    const above = parentOf(tree.path(s.id)[0]);
    if (s.parent !== undefined && !tree.byId.has(s.parent)) add('parent', [s.id], `State ${nameOf(s.id)} is inside a state that is not in the chart.`);
    else if (above !== undefined && tree.byId.has(above)) add('parent', [s.id], `State ${nameOf(s.id)} is inside itself.`);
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

  for (const t of chart.transitions) {
    const label = `The transition from ${nameOf(t.from)} to ${nameOf(t.to)}`;
    if (!tree.byId.has(t.from) || !tree.byId.has(t.to)) add('transition-end', [t.id], `${label} starts or ends at a state that is not in the chart.`);
    if (!Number.isInteger(t.priority) || t.priority < 1) add('wrong-priority', [t.id], `${label} needs a whole number of 1 or more as its priority, not ${t.priority}.`);
    const read = parseCondition(t.condition);
    if ('problem' in read) { add('condition', [t.id], `${label} has a condition that cannot be read. ${read.problem.text}`); continue; }
    for (const text of conditionProblems(read.value, chart.ports)) add('condition', [t.id], `${label} has a wrong condition. ${text}`);
    if (!isTimed(read.value)) continue;
    if (dt === undefined) { add('no-rate', [t.id], `${label} waits for a time, but the block has no rate. Give the block a rate.`, false); continue; }
    for (const c of parts(read.value)) if ((c.kind === 'duration' || c.kind === 'after') && stepsToReach(c.seconds, dt) > MAX_STEPS) add('time-too-long', [t.id], `${label} waits for ${c.seconds} s. That is more than ${MAX_STEPS} steps of ${dt} s.`);
  }
  for (const s of chart.states) {
    const out = chart.transitions.filter((t) => t.from === s.id);
    for (const p of new Set(out.map((t) => t.priority))) {
      const same = out.filter((t) => t.priority === p);
      if (same.length > 1) add('same-priority', same.map((t) => t.id), `${same.length} transitions out of state ${nameOf(s.id)} have the priority ${p}. Nothing says which one is first.`);
    }
  }

  const set = new Set<string>();
  for (const s of chart.states) {
    for (const [when, actions] of [['entry', s.entry], ['during', s.during], ['exit', s.exit]] as const) {
      for (const port of repeated((actions ?? []).map((a) => a.port))) add('action', [s.id], `The ${when} actions of state ${nameOf(s.id)} set "${port}" more than once. Nothing says which value is right.`);
      for (const a of actions ?? []) {
        set.add(a.port);
        for (const text of actionProblems(a, chart.ports)) add('action', [s.id], `An ${when} action of state ${nameOf(s.id)} is wrong. ${text}`.replace('An during', 'A during'));
      }
    }
  }
  for (const p of chart.ports) if (p.direction === 'out' && !set.has(p.name)) add('never-assigned', [p.name], `No state sets the out port "${p.name}". It keeps its first value for ever.`, false);

  // Without a clear tree and default transitions, nobody can say what is reached.
  if (!found.some((f) => ['no-state', 'same-id', 'parent', 'no-default', 'wrong-default', 'transition-end'].includes(f.kind))) {
    const reached = reachable(chart, tree);
    for (const s of chart.states) if (!reached.has(s.id)) add('unreachable', [s.id], `No way leads to state ${nameOf(s.id)}.`, false);
  }
  return found;
}

function ports(all: ChartPort[], add: (kind: ChartFindingKind, about: string[], text: string) => void) {
  for (const name of repeated(all.map((p) => p.name))) add('port-name', [name], `Two ports have the name "${name}".`);
  for (const { name } of all) {
    if (RESERVED.includes(name)) add('port-name', [name], `A port cannot have the name "${name}". It is a word of the conditions.`);
    else if (!NAME.test(name)) add('port-name', [name], `"${name}" cannot be the name of a port. Use letters, digits and _, and begin with a letter.`);
  }
}

function actionProblems({ port, value }: ChartAction, all: ChartPort[]): string[] {
  const out = all.find((p) => p.name === port);
  if (!out) return [`The block has no port "${port}".`];
  if (out.direction === 'in') return [`"${port}" is an in port. A chart sets only out ports.`];
  const read = parseValue(value);
  return 'problem' in read ? [read.problem.text] : valueProblems(read.value, out, all);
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
