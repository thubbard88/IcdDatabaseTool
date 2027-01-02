import type { Chart, ChartAction, ChartState, ChartTransition, Project, SoftwareBlock } from '../../model/types';
import { NUMBERS, type Numbers } from '../../newNumbers';
import { sameUnit } from '../../units';
import { blockIds, keepRemoved } from '../../usedIds';
import { setPlaces, type Gone, type Result } from '../edit';
import { blockById } from '../find';
import { parts, readCondition, readValue } from './condition';
import { isInner, stateTree, type StateTree } from './tree';

/**
 * The edits of a chart (issue 447), by the rules of core/blocks/edit.ts: a new project that keeps each object that it does
 * not touch, a sentence where an edit has no meaning, lists by ID, and orders as numbers. A condition and the value of an
 * action are kept as typed, also when they are wrong: Checks and the screen say what is wrong with them.
 *
 * A state counts as a 'block' and a transition as a 'line' in `gone`, which a screen only shows as text.
 */

export type When = 'entry' | 'during' | 'exit';
export const WHEN: readonly When[] = ['entry', 'during', 'exit'];

const refuse = (refused: string): Result => ({ refused });
const NO_CHART = 'That chart block is not there any more.';
const NO_STATE = 'That state is not there any more.';
const NO_TRANSITION = 'That transition is not there any more.';
const NO_ACTION = 'That action is not there any more.';

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface Open { block: SoftwareBlock; chart: Chart; tree: StateTree }

function chartIn(p: Project, blockId: string): Open | undefined {
  const block = blockById(p, blockId);
  if (block?.kind !== 'chart') return undefined;
  const chart = block.chart ?? { states: [], transitions: [] };
  return { block, chart, tree: stateTree({ ...chart, ports: [] }) };
}

/** The project with this chart in the block. The same project when nothing differs. A chart with nothing in it is left out. */
function put(p: Project, { block, chart }: Open, next: Chart): Project {
  if (next.states === chart.states && next.transitions === chart.transitions && next.start === chart.start) return p;
  const { chart: _old, ...rest } = block;
  const empty = !next.states.length && !next.transitions.length && next.start === undefined;
  const changed: SoftwareBlock = empty ? rest : { ...rest, chart: { ...next, states: [...next.states].sort(byId), transitions: [...next.transitions].sort(byId) } };
  return { ...p, blocks: p.blocks!.map((b) => (b === block ? changed : b)).sort(byId) as Project['blocks'] };
}

/** The list with one entry changed. The same list when it is the same entry. */
const swap = <T,>(list: T[], was: T, is: T): T[] => (was === is ? list : list.map((x) => (x === was ? is : x)));

/** The record with a field set, or without it. The same record when nothing differs. */
function field<T extends object, K extends keyof T>(x: T, key: K, value: T[K] | undefined): T {
  if (x[key] === value && (value !== undefined || !(key in x))) return x;
  if (value !== undefined) return { ...x, [key]: value };
  const { [key]: _gone, ...rest } = x;
  return rest as T;
}

const containerName = (tree: StateTree, id: string | undefined) => (id === undefined ? 'the top level' : `state ${tree.byId.get(id)?.name ?? 'that is gone'}`);

/** The state around this one, or undefined for the top level, also when the one that it names is gone. */
const startOf = (chart: Chart, tree: StateTree, container: string | undefined) => (container === undefined ? chart.start : tree.byId.get(container)?.start);

/** Sets or takes away the default transition of the top level or of a state. */
function withStart(chart: Chart, container: string | undefined, start: string | undefined): Chart {
  if (container === undefined) return field(chart, 'start', start);
  const state = chart.states.find((s) => s.id === container);
  if (!state) return chart;
  const next = field(state, 'start', start);
  return next === state ? chart : { ...chart, states: swap(chart.states, state, next) };
}

/** Why no state of this level can have the name. */
export function stateNameRefusal(chart: Pick<Chart, 'states'> | undefined, name: string, outer: string | undefined, self?: string): string | undefined {
  if (!name.trim()) return 'A state needs a name.';
  if (name !== name.trim() || /[\x00-\x1f\x7f\u2028\u2029]/.test(name) || name.length > 100) return 'A name is one line of at most 100 characters, without spaces at its ends.';
  if (chart?.states.some((s) => s.id !== self && s.outer === outer && s.name === name)) return `There is a state ${name} at this level already. Give it another name.`;
  return undefined;
}

export function addState(p: Project, blockId: string, { name, outer }: { name: string; outer?: string }, from: Numbers = NUMBERS): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const { chart, tree } = open;
  if (outer !== undefined && !tree.byId.has(outer)) return refuse(NO_STATE);
  const why = stateNameRefusal(chart, name, outer);
  if (why) return refuse(why);
  const id = blockIds(p, from)(`${blockId}-S`);
  const state: ChartState = { id, name, ...(outer !== undefined && { outer }) };
  let next: Chart = { ...chart, states: [...chart.states, state] };
  // The first state of a level: only one can be first, so the default transition leads to it.
  if (!chart.states.some((s) => s.outer === outer) && startOf(chart, tree, outer) === undefined) next = withStart(next, outer, id);
  return { project: put(p, open, next), id };
}

export function renameState(p: Project, blockId: string, stateId: string, name: string): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const state = open.tree.byId.get(stateId);
  if (!state) return refuse(NO_STATE);
  if (state.name === name) return { project: p };
  const why = stateNameRefusal(open.chart, name, state.outer, stateId);
  if (why) return refuse(why);
  return { project: put(p, open, { ...open.chart, states: swap(open.chart.states, state, { ...state, name }) }), id: stateId };
}

/** Why a state or a transition is as it is. Empty takes it away. */
export function setDescription(p: Project, blockId: string, id: string, text: string): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const { chart } = open;
  const description = text.trim() || undefined;
  const state = chart.states.find((s) => s.id === id);
  if (state) return { project: put(p, open, { ...chart, states: swap(chart.states, state, field(state, 'description', description)) }), id };
  const t = chart.transitions.find((x) => x.id === id);
  if (!t) return refuse('That state or transition is not there any more.');
  return { project: put(p, open, { ...chart, transitions: swap(chart.transitions, t, field(t, 'description', description)) }), id };
}

const label = (tree: StateTree, t: { from: string; to: string }) =>
  `The transition from ${tree.byId.get(t.from)?.name ?? 'a state that is gone'} to ${tree.byId.get(t.to)?.name ?? 'a state that is gone'}`;

/**
 * Removes a state with the states inside it, all transitions at any of them and the default transitions that lead there.
 * `gone` names all of it.
 */
export function removeState(p: Project, blockId: string, stateId: string): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const { chart, tree } = open;
  if (!tree.byId.has(stateId)) return refuse(NO_STATE);
  // The one that was chosen is named first.
  const out = new Set([stateId, ...chart.states.filter((s) => tree.holds(stateId, s.id)).map((s) => s.id)]);
  const gone: Gone[] = [...out].map((id): Gone => ({ id, what: 'block', text: `State ${tree.byId.get(id)!.name}.` }));
  const transitions = chart.transitions.filter((t) => {
    if (!out.has(t.from) && !out.has(t.to)) return true;
    gone.push({ id: t.id, what: 'line', text: `${label(tree, t)}.` });
    return false;
  });
  let next: Chart = { ...chart, states: chart.states.filter((s) => !out.has(s.id)), transitions };
  for (const container of [undefined, ...next.states.map((s) => s.id)]) {
    const start = container === undefined ? next.start : next.states.find((s) => s.id === container)?.start;
    if (start === undefined || !out.has(start)) continue;
    gone.push({ id: `start ${container ?? ''}`, what: 'line', text: `The default transition of ${containerName(tree, container)}.` });
    next = withStart(next, container, undefined);
  }
  const removed = put(p, open, next);
  const places = setPlaces(removed, blockId, Object.fromEntries([...out].map((id) => [id, undefined])));
  return { project: keepRemoved(p, 'refused' in places ? removed : places.project), gone };
}

/* ---------- Transitions ---------- */

/** The number after the highest one among those of one state and one sort (R7). */
function nextOrder(tree: StateTree, transitions: ChartTransition[], of: { from: string; to: string }, not?: string): number {
  const inner = isInner(tree, of);
  return transitions.reduce((most, t) => (t.id !== not && t.from === of.from && isInner(tree, t) === inner && Number.isSafeInteger(t.order) ? Math.max(most, t.order) : most), 0) + 1;
}

/**
 * A transition that an edit moved to another state or sort keeps its number where it is free there. Else it goes last.
 * `notes` says which ones.
 */
function keepOrdersApart(before: Open, next: Chart, notes: Gone[]): Chart {
  const tree = stateTree({ ...next, ports: [] });
  const sortOf = (t: ChartTransition, of: StateTree) => `${t.from} ${isInner(of, t)}`;
  const was = new Map(before.chart.transitions.map((t) => [t.id, sortOf(t, before.tree)]));
  const moved = next.transitions.filter((t) => was.get(t.id) !== sortOf(t, tree)).sort((a, b) => a.order - b.order || byId(a, b));
  const waiting = new Set(moved.map((t) => t.id));
  let transitions = next.transitions;
  for (const t of moved) {
    waiting.delete(t.id);
    // Those that are still to be looked at give way to this one.
    const taken = transitions.some((x) => x.id !== t.id && !waiting.has(x.id) && x.order === t.order && sortOf(x, tree) === sortOf(t, tree));
    if (!taken) continue;
    const order = nextOrder(tree, transitions, t, t.id);
    notes.push({ id: t.id, what: 'line', text: `${label(tree, t)} now has the order ${order}.` });
    transitions = transitions.map((x) => (x.id === t.id ? { ...x, order } : x));
  }
  return transitions === next.transitions ? next : { ...next, transitions };
}

/** Puts a state into another one, or to the top level. Its transitions stay at it. */
export function moveState(p: Project, blockId: string, stateId: string, outer: string | undefined): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const { chart, tree } = open;
  const state = tree.byId.get(stateId);
  if (!state) return refuse(NO_STATE);
  if (state.outer === outer) return { project: p };
  if (outer !== undefined && !tree.byId.has(outer)) return refuse(NO_STATE);
  if (outer !== undefined && (outer === stateId || tree.holds(stateId, outer))) return refuse(`State ${state.name} cannot go into ${tree.byId.get(outer)!.name}: it would be inside itself.`);
  const why = stateNameRefusal(chart, state.name, outer, stateId);
  if (why) return refuse(why);
  const notes: Gone[] = [];
  let next: Chart = { ...chart, states: swap(chart.states, state, field(state, 'outer', outer)) };
  if (startOf(chart, tree, state.outer) === stateId) {
    next = withStart(next, state.outer, undefined);
    notes.push({ id: stateId, what: 'line', text: `The default transition of ${containerName(tree, state.outer)} is gone.` });
  }
  if (!chart.states.some((s) => s.outer === outer) && startOf(chart, tree, outer) === undefined) next = withStart(next, outer, stateId);
  // The same arrow can mean something else now: an inner one does not leave its source.
  const after = stateTree({ ...next, ports: [] });
  for (const t of chart.transitions) {
    const inner = isInner(after, t);
    if (inner !== isInner(tree, t)) notes.push({ id: t.id, what: 'line', text: `${label(tree, t)} is ${inner ? `an inner transition now and does not leave ${after.byId.get(t.from)!.name}` : 'no inner transition any more and leaves its source'}.` });
  }
  next = keepOrdersApart(open, next, notes);
  const moved = put(p, open, next);
  // A place counts from the state around it, so the old one means nothing now.
  const places = setPlaces(moved, blockId, { [stateId]: undefined });
  return { project: 'refused' in places ? moved : places.project, id: stateId, ...(notes.length && { gone: notes }) };
}

/** The default transition of the level of this state leads to it. */
export function setStart(p: Project, blockId: string, stateId: string): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const state = open.tree.byId.get(stateId);
  if (!state) return refuse(NO_STATE);
  const container = state.outer !== undefined && open.tree.byId.has(state.outer) ? state.outer : undefined;
  return { project: put(p, open, withStart(open.chart, container, stateId)), id: stateId };
}

export function removeStart(p: Project, blockId: string, container: string | undefined): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  return { project: put(p, open, withStart(open.chart, container, undefined)) };
}

/* ---------- Conditions and numbers ---------- */

const unitMatches = (a: string | undefined, b: string | undefined) => (a && b ? sameUnit(a, b) : !a && !b);

/** Each number of a condition with the port that it is compared with. Nothing when the text cannot be read. */
function numbers(block: SoftwareBlock, text: string | undefined): { port: string; unit: string | undefined; number: string }[] | undefined {
  const read = readCondition(text ?? '');
  if ('problem' in read) return undefined;
  return parts(read.value).flatMap((c) => {
    if (c.kind !== 'compare') return [];
    return [[c.left, c.right], [c.right, c.left]].flatMap(([a, b]) => {
      const port = b.kind === 'name' ? block.ports.find((x) => x.name === b.name && x.direction === 'in' && !x.call) : undefined;
      return a.kind === 'number' && port ? [{ port: port.id, unit: port.type?.unit, number: a.text }] : [];
    });
  });
}

/**
 * The units of the numbers of a new text (R31). A number that is typed now is in the unit of its port. One that was there
 * before keeps the unit that it was written in, also when the port has another one now: then the chart asks.
 */
function unitsFor(block: SoftwareBlock, before: ChartTransition | undefined, text: string): Record<string, string> | undefined {
  const now = numbers(block, text);
  const old = numbers(block, before?.condition);
  const knows = (port: string) => before?.units !== undefined && Object.hasOwn(before.units, port);
  const oldUnit = (port: string) => (knows(port) ? before!.units![port] : undefined);
  const names = (of: string | undefined) => block.ports.filter((x) => x.direction === 'in' && !x.call && new RegExp(`(?<![\\w:])${x.name.replace(/\W/g, '\\$&')}(?![\\w:])`).test(of ?? ''));
  // Of a text that could not be read, each port that it names had this unit, or none.
  const unread = old ? undefined : new Set(names(before?.condition).map((x) => x.id));
  const then = (port: string, current: string | undefined) => (knows(port) || unread?.has(port) ? oldUnit(port) : current);
  // What cannot be read keeps what was known, and the units of all ports that it names, until it can be read again.
  if (!now) {
    const kept = names(text).flatMap((x): [string, string][] => { const unit = old?.some((y) => y.port === x.id) ? oldUnit(x.id) : then(x.id, x.type?.unit); return unit === undefined ? [] : [[x.id, unit]]; });
    const all = { ...before?.units, ...Object.fromEntries(kept) };
    return Object.keys(all).length ? all : undefined;
  }
  const has = (list: { port: string; number: string }[], x: { port: string; number: string }) => list.some((y) => y.port === x.port && y.number === x.number);
  const units: [string, string][] = [];
  for (const port of [...new Set(now.map((x) => x.port))].sort()) {
    const current = now.find((x) => x.port === port)!.unit;
    const written = now.filter((x) => x.port === port).map((x) => {
      if (!old) return then(port, current);
      if (has(old, x)) return oldUnit(port);
      // The same number that stood beside another port, which it left.
      const from = old.find((y) => y.number === x.number && !has(now, y));
      return from ? oldUnit(from.port) : current;
    });
    const other = written.findIndex((u) => !unitMatches(u, current));
    const unit = other >= 0 ? written[other] : written[0];
    if (unit !== undefined) units.push([port, unit]);
  }
  return units.length ? Object.fromEntries(units) : undefined;
}

const sameRecord = (a: Record<string, string> | undefined, b: Record<string, string> | undefined) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());

function withCondition(t: ChartTransition, text: string | undefined, units: Record<string, string> | undefined): ChartTransition {
  const next = field(t, 'condition', text);
  return sameRecord(t.units, units) ? next : field(next, 'units', units);
}

export function addTransition(p: Project, blockId: string, { from, to, condition }: { from: string; to: string; condition?: string }, numbersFrom: Numbers = NUMBERS): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  if (!open.tree.byId.has(from) || !open.tree.byId.has(to)) return refuse(NO_STATE);
  const id = blockIds(p, numbersFrom)(`${blockId}-T`);
  const text = condition?.trim() || undefined;
  const t = withCondition({ id, from, to, order: nextOrder(open.tree, open.chart.transitions, { from, to }) }, text, text === undefined ? undefined : unitsFor(open.block, undefined, text));
  return { project: put(p, open, { ...open.chart, transitions: [...open.chart.transitions, t] }), id };
}

function transition(p: Project, blockId: string, id: string, change: (t: ChartTransition, open: Open) => ChartTransition): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const t = open.chart.transitions.find((x) => x.id === id);
  if (!t) return refuse(NO_TRANSITION);
  return { project: put(p, open, { ...open.chart, transitions: swap(open.chart.transitions, t, change(t, open)) }), id };
}

/** The condition as typed. Empty: always true. */
export function setCondition(p: Project, blockId: string, id: string, given: string): Result {
  return transition(p, blockId, id, (t, { block }) => {
    const text = given.trim() || undefined;
    if (text === t.condition) return t;
    return withCondition(t, text, text === undefined ? undefined : unitsFor(block, t, text));
  });
}

/** A person says that the numbers of the condition are right in the units that the ports have now. */
export function confirmCondition(p: Project, blockId: string, id: string): Result {
  return transition(p, blockId, id, (t, { block }) => {
    const now = numbers(block, t.condition);
    if (!now) return t;
    const units = Object.fromEntries(now.flatMap((x) => (x.unit ? [[x.port, x.unit]] : [])).sort());
    return withCondition(t, t.condition, Object.keys(units).length ? units : undefined);
  });
}

/** Moves a transition to another source or target. */
export function setEnds(p: Project, blockId: string, id: string, ends: { from?: string; to?: string }): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const t = open.chart.transitions.find((x) => x.id === id);
  if (!t) return refuse(NO_TRANSITION);
  const [from, to] = [ends.from ?? t.from, ends.to ?? t.to];
  if ((ends.from !== undefined && !open.tree.byId.has(from)) || (ends.to !== undefined && !open.tree.byId.has(to))) return refuse(NO_STATE);
  if (from === t.from && to === t.to) return { project: p };
  const notes: Gone[] = [];
  const next = keepOrdersApart(open, { ...open.chart, transitions: swap(open.chart.transitions, t, { ...t, from, to }) }, notes);
  return { project: put(p, open, next), id, ...(notes.length && { gone: notes }) };
}

/**
 * Gives a transition this order among those of its state and sort. It comes before the one that has the number now when it
 * moves up, and after it when it moves down, also where numbers are missing. Then they are numbered anew from 1.
 */
export function setTransitionOrder(p: Project, blockId: string, id: string, place: number): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const { chart, tree } = open;
  const t = chart.transitions.find((x) => x.id === id);
  if (!t) return refuse(NO_TRANSITION);
  if (!Number.isSafeInteger(place) || place < 1) return refuse('An order is a whole number from 1.');
  const sort = chart.transitions.filter((x) => x.from === t.from && isInner(tree, x) === isInner(tree, t)).sort((a, b) => a.order - b.order || byId(a, b));
  const order = sort.filter((x) => x !== t);
  const up = !(place > t.order);
  const before = order.findIndex((x) => (up ? x.order >= place : x.order > place));
  order.splice(before < 0 ? order.length : before, 0, t);
  const number = new Map(order.map((x, i) => [x, i + 1]));
  if (order.every((x) => x.order === number.get(x))) return { project: p, id };
  const transitions = chart.transitions.map((x) => (number.has(x) && x.order !== number.get(x) ? { ...x, order: number.get(x)! } : x));
  return { project: put(p, open, { ...chart, transitions }), id };
}

export function removeTransition(p: Project, blockId: string, id: string): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const t = open.chart.transitions.find((x) => x.id === id);
  if (!t) return refuse(NO_TRANSITION);
  const next = put(p, open, { ...open.chart, transitions: open.chart.transitions.filter((x) => x !== t) });
  return { project: keepRemoved(p, next), gone: [{ id, what: 'line', text: `${label(open.tree, t)}.` }] };
}

/* ---------- Actions ---------- */

function state(p: Project, blockId: string, stateId: string, change: (s: ChartState, open: Open) => { state: ChartState; id?: string } | { refused: string }): Result {
  const open = chartIn(p, blockId);
  if (!open) return refuse(NO_CHART);
  const s = open.tree.byId.get(stateId);
  if (!s) return refuse(NO_STATE);
  const made = change(s, open);
  if ('refused' in made) return made;
  return { project: put(p, open, { ...open.chart, states: swap(open.chart.states, s, made.state) }), ...(made.id !== undefined && { id: made.id }) };
}

const withList = (s: ChartState, when: When, list: ChartAction[]) => field(s, when, list.length ? [...list].sort(byId) : undefined);

/**
 * Adds an action, or with `id` changes one: this out port gets this value. The value is kept as typed. A number keeps the
 * unit that it was written in (R31); a number that is typed now is in the unit of the port.
 */
export function setAction(p: Project, blockId: string, stateId: string, when: When, { id, port, value }: { id?: string; port: string; value: string }, from: Numbers = NUMBERS): Result {
  return state(p, blockId, stateId, (s, { block }) => {
    const list = s[when] ?? [];
    const old = id === undefined ? undefined : list.find((a) => a.id === id);
    if (id !== undefined && !old) return { refused: NO_ACTION };
    const out = block.ports.find((x) => x.id === port);
    // An action whose port is gone can still get another value.
    if (port !== old?.port && (!out || out.direction !== 'out' || out.call)) return { refused: 'An action sets an out port of this block. Choose one.' };
    const text = value.trim();
    if (!text) return { refused: 'An action needs a value: a number, true, false, a value such as Mode::Standby or an in port.' };
    if (list.some((a) => a !== old && a.port === port)) return { refused: `The ${when} actions of state ${s.name} set ${out?.name ?? 'this port'} already. One list sets a port once.` };
    const number = (x: string) => { const read = readValue(x); return 'value' in read && read.value.kind === 'number' ? read.value.text : undefined; };
    const now = number(text);
    const unit = now === undefined ? undefined : old && number(old.value) === now ? old.unit : out?.type?.unit;
    const made: ChartAction = { id: old?.id ?? blockIds(p, from)(`${stateId}-A`), port, value: text, ...(unit !== undefined && { unit }) };
    if (old && old.port === made.port && old.value === made.value && old.unit === made.unit) return { state: s, id: old.id };
    return { state: withList(s, when, old ? swap(list, old, made) : [...list, made]), id: made.id };
  });
}

/** A person says that the number of an action is right in the unit that the port has now. */
export function confirmAction(p: Project, blockId: string, stateId: string, actionId: string): Result {
  return state(p, blockId, stateId, (s, { block }) => {
    for (const when of WHEN) {
      const a = s[when]?.find((x) => x.id === actionId);
      if (!a) continue;
      const unit = block.ports.find((x) => x.id === a.port)?.type?.unit;
      const made = field(a, 'unit', unit);
      return { state: made === a ? s : withList(s, when, swap(s[when]!, a, made)), id: actionId };
    }
    return { refused: NO_ACTION };
  });
}

export function removeAction(p: Project, blockId: string, stateId: string, actionId: string): Result {
  const done = state(p, blockId, stateId, (s) => {
    for (const when of WHEN) {
      const list = s[when];
      if (list?.some((a) => a.id === actionId)) return { state: withList(s, when, list.filter((a) => a.id !== actionId)) };
    }
    return { refused: NO_ACTION };
  });
  return 'refused' in done ? done : { project: keepRemoved(p, done.project) };
}
