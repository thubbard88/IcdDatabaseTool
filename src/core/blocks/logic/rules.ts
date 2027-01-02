import { once } from '../../once';
import { sameUnit } from '../../units';
import { byId, dataOrder, type Feeds } from './order';
import type { BlockPort, ElementKind, Logic, LogicElement, Shape, Source } from './types';
import { COMPARISONS, isFloat, isGate, isValueType, written } from './values';

/** What is wrong, in a sentence, and the permanent ID of the element or port that it is about. Not part of Checks yet. */
export interface Problem { about: string; text: string }

/** The name of each element in a sentence, and the number of its ports. A gate says its number itself. */
const KINDS: Record<ElementKind, { word: string; ports: number | 'stated' }> = {
  AND: { word: 'AND', ports: 'stated' }, OR: { word: 'OR', ports: 'stated' }, XOR: { word: 'XOR', ports: 'stated' }, NOT: { word: 'NOT', ports: 1 },
  compare: { word: 'Comparison', ports: 2 }, select: { word: 'Select', ports: 3 }, latch: { word: 'Latch', ports: 2 }, edge: { word: 'Edge detect', ports: 1 },
  'on-delay': { word: 'On delay', ports: 1 }, 'off-delay': { word: 'Off delay', ports: 1 }, 'unit-delay': { word: 'Unit delay', ports: 1 },
  constant: { word: 'Constant', ports: 0 }, add: { word: 'Add', ports: 2 }, subtract: { word: 'Subtract', ports: 2 }, min: { word: 'Min', ports: 2 }, max: { word: 'Max', ports: 2 },
  negate: { word: 'Negate', ports: 1 }, abs: { word: 'Abs', ports: 1 }, multiply: { word: 'Multiply by a constant', ports: 1 },
};
/** The longest time, in steps, the same as for charts (#445). With more, the slack in stepsOf is a large part of a step, and then whole steps. */
const MOST_STEPS = 100_000_000;

const known = (e: LogicElement) => Object.hasOwn(KINDS, e.kind);
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1;
const portsOf = (e: LogicElement): number => {
  const { ports } = KINDS[e.kind];
  if (ports !== 'stated') return ports;
  const { inputs } = e as { inputs?: unknown };
  return isCount(inputs) ? inputs : 0;
};
const named = (e: LogicElement) => `${known(e) ? KINDS[e.kind].word : 'Element'} "${e.name ?? e.id}"`;
const sizeOf = (s: Shape) => (s.length === undefined ? 'one value' : `a vector of ${s.length}`);
const isNumber = (s: Shape) => s.type !== 'boolean';

/** What is wrong with the options of an element, without looking at its lines. */
function optionProblems(e: LogicElement): string[] {
  const it = named(e);
  if (isGate(e)) return isCount(e.inputs) ? [] : [`${it} needs a whole number of ports, 1 or more.`];
  switch (e.kind) {
    case 'NOT':
      return (e as { inputs?: number }).inputs === undefined || (e as { inputs?: number }).inputs === 1 ? [] : [`${it} always has one port.`];
    case 'compare':
      if (!Object.hasOwn(COMPARISONS, e.op)) return [`${it} has no comparison that is known. Use ==, !=, <, <=, > or >=.`];
      if (e.tolerance === undefined) return [];
      if (e.op !== '==' && e.op !== '!=') return [`${it} has a tolerance. Only == and != can have one.`];
      return Number.isFinite(e.tolerance) && e.tolerance >= 0 ? [] : [`${it} needs a tolerance of 0 or more.`];
    case 'latch':
      return [
        ...(e.wins === undefined || e.wins === 'reset' || e.wins === 'set' ? [] : [`${it} has to say whether set or reset wins.`]),
        ...(e.start === undefined || typeof e.start === 'boolean' ? [] : [`${it} needs a start value that is true or false.`]),
      ];
    case 'edge':
      return ['rising', 'falling', 'both'].includes(e.edge) ? [] : [`${it} has to look for a rising edge, a falling edge or both.`];
    case 'on-delay': case 'off-delay':
      return Number.isFinite(e.time) && e.time >= 0 ? [] : [`${it} needs a time of 0 s or more.`];
    case 'unit-delay':
      return shapeProblems(it, e) ?? (written(e.type, e.start) === undefined ? [`${it} has a start value that ${e.type} cannot hold.`] : []);
    case 'constant': {
      if (!isValueType(e.type)) return [`${it} has the type ${e.type}, which a logic block does not know.`];
      const values = Array.isArray(e.value) ? e.value : [e.value];
      if (!values.length) return [`${it} has no value.`];
      return values.every((v) => written(e.type, v) !== undefined) ? [] : [`${it} has a value that ${e.type} cannot hold.`];
    }
    default: return [];
  }
}

function shapeProblems(it: string, s: Shape): string[] | undefined {
  if (!isValueType(s.type)) return [`${it} has the type ${s.type as string}, which a logic block does not know.`];
  return s.length === undefined || isCount(s.length) ? undefined : [`${it} needs a length that is a whole number, 1 or more.`];
}

/** One thing that goes into an element: its name for a sentence, and what it carries. */
interface Fed extends Shape { name: string }

/** Vectors have the same length. One value goes with any vector. */
function lengthProblem(it: string, fed: readonly Fed[]): string | undefined {
  const first = fed.find((f) => f.length !== undefined);
  const other = first && fed.find((f) => f.length !== undefined && f.length !== first.length);
  return other && `${it}: ${first.name} is ${sizeOf(first)} and ${other.name} is ${sizeOf(other)}. Vectors need the same length.`;
}

/** The same type and the same unit. Nothing is converted, because nobody would see it in the diagram. */
function pairProblem(it: string, [a, b]: readonly Fed[]): string | undefined {
  if (a.type !== b.type) return `${it}: ${a.name} is ${a.type} and ${b.name} is ${b.type}. Both need the same type.`;
  return isNumber(a) ? unitProblem(it, a, b) : undefined;
}

function unitProblem(it: string, a: Fed, b: Fed): string | undefined {
  const [x, y] = [a, b].map((s) => s.unit?.trim() ?? '');
  const says = (f: Fed, unit: string) => `${f.name} ${unit ? `is in ${unit}` : 'has no unit'}`;
  return sameUnit(x, y) ? undefined : `${it}: ${says(a, x)} and ${says(b, y)}. Both need the same unit.`;
}

/** What an element gives, or what is wrong with what goes into it. */
function result(e: LogicElement, fed: readonly Fed[]): Shape | string {
  const it = named(e);
  const length = fed.find((f) => f.length !== undefined)?.length;
  const sized = (s: Shape): Shape => ({ type: s.type, ...(length === undefined ? {} : { length }), ...(s.unit === undefined || s.type === 'boolean' ? {} : { unit: s.unit }) });
  const notBoolean = (list: readonly Fed[]) => list.filter(isNumber).map((f) => `${it}: ${f.name} is ${f.type}. It has to be boolean. Use a comparison first.`)[0];
  const noNumber = fed.filter((f) => !isNumber(f)).map((f) => `${it}: ${f.name} is boolean. It has to be a number.`)[0];
  // One port: a vector gives one value. Several ports: value by value.
  if (isGate(e)) return notBoolean(fed) ?? lengthProblem(it, fed) ?? (fed.length === 1 ? { type: 'boolean' } : sized({ type: 'boolean' }));
  switch (e.kind) {
    case 'NOT': case 'latch': case 'edge': case 'on-delay': case 'off-delay':
      return notBoolean(fed) ?? lengthProblem(it, fed) ?? sized({ type: 'boolean' });
    case 'compare':
      return noNumber ?? pairProblem(it, fed) ?? lengthProblem(it, fed)
        ?? (e.tolerance === undefined ? undefined : !isFloat(fed[0].type) ? `${it} has a tolerance. Only float32 and float64 can have one.`
          : written(fed[0].type, e.tolerance) === undefined ? `${it} has a tolerance that ${fed[0].type} cannot hold.` : undefined)
        ?? sized({ type: 'boolean' });
    case 'select':
      return notBoolean(fed.slice(0, 1)) ?? pairProblem(it, fed.slice(1)) ?? lengthProblem(it, fed) ?? sized(fed[1]);
    case 'add': case 'subtract': case 'min': case 'max':
      return noNumber ?? pairProblem(it, fed) ?? lengthProblem(it, fed) ?? sized(fed[0]);
    case 'negate': case 'abs':
      return noNumber ?? sized(fed[0]);
    case 'multiply':
      return noNumber ?? (written(fed[0].type, e.by) === undefined ? `${it} has a constant that ${fed[0].type} cannot hold.` : sized(fed[0]));
    case 'unit-delay':
      return carries(it, e, fed[0]) ?? stated(e);
    case 'constant':
      return stated({ type: e.type, unit: e.unit, ...(Array.isArray(e.value) ? { length: e.value.length } : {}) });
  }
}

const stated = ({ type, length, unit }: Shape): Shape => ({ type, ...(length === undefined ? {} : { length }), ...(unit === undefined ? {} : { unit }) });

/** A unit delay and a port of the block state what they carry. What arrives has to be just that. */
function carries(it: string, s: Shape, f: Fed): string | undefined {
  if (f.type !== s.type) return `${it} is ${s.type}, and ${f.name} is ${f.type}. Both need the same type.`;
  if (f.length !== s.length) return `${it} is ${sizeOf(s)}, and ${f.name} is ${sizeOf(f)}. Both need the same length.`;
  return isNumber(s) ? unitProblem(it, { ...s, name: 'it' }, f) : undefined;
}

export interface Prepared {
  problems: readonly Problem[];
  /** In the order in which they are worked out. */
  elements: readonly LogicElement[];
  feeds: Feeds;
  /** What each element gives, by its ID. */
  shapes: ReadonlyMap<string, Shape>;
  /** What goes to each port of the block that gives a value, by the ID of the port. */
  ends: ReadonlyMap<string, Source>;
}

/**
 * All that follows from the diagram alone. It is kept for one diagram, so a diagram is never changed in place. All lists
 * are read in the order of the IDs, so the place in a list changes neither the order nor the problems.
 */
export const prepare = once((given: Logic): Prepared => {
  const logic: Logic = { inputs: byId(given.inputs), outputs: byId(given.outputs), elements: byId(given.elements), lines: byId(given.lines) };
  const problems: Problem[] = [];
  const say = (about: string, text: string) => { problems.push({ about, text }); };

  const twice = (list: readonly { id: string }[], what: string) => {
    for (const id of new Set(byId(list).map((x) => x.id).filter((x, i, all) => i > 0 && all[i - 1] === x))) say(id, `Two ${what} have the ID "${id}". Each needs its own.`);
  };
  twice([...logic.inputs, ...logic.outputs], 'ports of the block');
  twice(logic.elements, 'elements');
  twice(logic.lines, 'lines');
  // With an ID that means two things, nothing else can be said for certain.
  if (problems.length) return { problems, elements: [], feeds: new Map(), shapes: new Map(), ends: new Map() };

  const into = new Map(logic.inputs.map((p) => [p.id, p]));
  const outOf = new Map(logic.outputs.map((p) => [p.id, p]));
  const elementOf = new Map(logic.elements.map((e) => [e.id, e]));
  /** Those with a problem of their own. What follows from it is not said as well. */
  const broken = new Set<string>();

  for (const p of [...logic.inputs, ...logic.outputs]) for (const text of shapeProblems(`Port "${p.name}"`, p) ?? []) { broken.add(`port ${p.id}`); say(p.id, text); }
  for (const e of logic.elements) {
    const wrong = known(e) ? optionProblems(e) : [`${named(e)} is of the kind "${(e as { kind: string }).kind}", which a logic block does not have. Use a code block for it.`];
    for (const text of wrong) { broken.add(e.id); say(e.id, text); }
  }

  const feeds = new Map<string, (Source | undefined)[]>(logic.elements.map((e) => [e.id, Array.from({ length: known(e) ? portsOf(e) : 0 }, () => undefined)]));
  const ends = new Map<string, Source>();
  for (const { from, to } of logic.lines) {
    const about = 'port' in to ? to.port : to.element;
    if ('port' in from ? !into.has(from.port) : !elementOf.has(from.element)) { say(about, `A line begins at "${'port' in from ? from.port : from.element}", which is not there.`); continue; }
    if ('port' in to) {
      const end = outOf.get(to.port);
      if (!end) say(about, `A line ends at "${to.port}", which is not there.`);
      else if (ends.has(to.port)) say(about, `Port "${end.name}" has two lines. It can have one.`);
      else ends.set(to.port, from);
      continue;
    }
    const e = elementOf.get(to.element);
    if (!e) { say(about, `A line ends at "${to.element}", which is not there.`); continue; }
    if (broken.has(e.id)) continue;
    const ports = feeds.get(e.id)!;
    if (!Number.isInteger(to.at) || to.at < 1 || to.at > ports.length) {
      say(about, e.kind === 'multiply' && to.at === 2 ? `${named(e)} cannot multiply two signals. Use a code block for that.` : `${named(e)} has no port ${to.at}.`);
    } else if (ports[to.at - 1]) say(about, `Port ${to.at} of ${named(e)} has two lines. It can have one.`);
    else ports[to.at - 1] = from;
  }

  const order = dataOrder(logic.elements, feeds);
  if (order.loop.length) say(order.loop[0].id, `There is a loop without a unit delay: ${[...order.loop, order.loop[0]].map(named).join(' → ')}. Put a unit delay into it.`);

  const shapes = new Map<string, Shape>();
  // A unit delay states what it carries, so those who read it need not wait for it.
  for (const e of logic.elements) if (e.kind === 'unit-delay' && !broken.has(e.id)) shapes.set(e.id, stated(e));
  const fed = (s: Source): Fed | undefined => {
    if ('port' in s) { const p = into.get(s.port)!; return broken.has(`port ${p.id}`) ? undefined : { ...stated(p), name: `"${p.name}"` }; }
    const shape = shapes.get(s.element);
    return shape && { ...shape, name: named(elementOf.get(s.element)!) };
  };
  for (const e of logic.elements) if (!broken.has(e.id)) feeds.get(e.id)!.forEach((s, i) => { if (!s) say(e.id, `Port ${i + 1} of ${named(e)} has no line.`); });
  const check = (e: LogicElement) => {
    if (broken.has(e.id)) return;
    const all = feeds.get(e.id)!.map((s) => s && fed(s));
    if (all.some((f) => !f)) return;
    const gives = result(e, all as Fed[]);
    if (typeof gives === 'string') say(e.id, gives); else shapes.set(e.id, gives);
  };
  // What a unit delay reads can come after it, so it is checked last.
  for (const e of order.elements) if (e.kind !== 'unit-delay') check(e);
  for (const e of order.elements) if (e.kind === 'unit-delay') check(e);

  for (const p of logic.outputs) endProblem(p, ends.get(p.id), fed).forEach((text) => say(p.id, text));
  return { problems, elements: order.elements, feeds, shapes, ends };
});

/** A logic block gives booleans only. This keeps it a monitor: a control law is a code block. */
function endProblem(p: BlockPort, from: Source | undefined, fed: (s: Source) => Fed | undefined): string[] {
  const it = `Port "${p.name}"`;
  if (!isValueType(p.type)) return [];
  const f = from && fed(from);
  const number = isNumber(p) ? p.type : f && isNumber(f) ? f.type : undefined;
  if (number) return [`${it} gives a number (${number}). A logic block gives only booleans. Compare the number with a limit, or use a code block.`];
  if (!from) return [`${it} has no line.`];
  const wrong = f && carries(it, p, f);
  return wrong ? [wrong] : [];
}

/** What is wrong with the times, which depends on the step of the block. Without a rate the block has no step. */
export function timeProblems(logic: Logic, dt: number | undefined): Problem[] {
  if (dt !== undefined && !(Number.isFinite(dt) && dt > 0)) return [{ about: '', text: 'The time of one step has to be more than 0 s.' }];
  return byId(logic.elements).flatMap((e) => {
    if (e.kind !== 'on-delay' && e.kind !== 'off-delay') return [];
    if (dt === undefined) return [{ about: e.id, text: `${named(e)} needs the rate of the block. Give the block a rate.` }];
    // Divided here, because a time that is far too long has no number of steps.
    return e.time / dt > MOST_STEPS ? [{ about: e.id, text: `${named(e)} takes more than 100 million steps. Use a shorter time or a lower rate.` }] : [];
  });
}

/** All that is wrong with a logic diagram. An empty list means that it can be worked out. */
export function logicProblems(logic: Logic, dt: number | undefined): Problem[] {
  return [...prepare(logic).problems, ...timeProblems(logic, dt)];
}
