import { once } from '../../once';
import type { Fed } from './definition';
import { definitionOf } from './elements';
import { byId, dataOrder, type Feeds } from './order';
import { carries, isCount, isNumber, lengthWrong, stated, typeWrong } from './shapeRules';
import type { BlockPort, Logic, LogicElement, Shape, Source } from './types';
import { isValueType } from './values';

/** What is wrong, in a sentence, and the permanent ID of the element or port that it is about. Not part of Checks yet. */
export interface Problem { about: string; text: string }

/** The longest time, in steps, the same as for charts (#445). With more, the slack in stepsOf is a large part of a step, and then whole steps. */
const MOST_STEPS = 100_000_000;

const portsOf = (e: LogicElement): number => {
  const ports = definitionOf(e)?.ports ?? 0;
  if (ports !== 'inputs') return ports;
  const { inputs } = e as { inputs?: unknown };
  return isCount(inputs) ? inputs : 0;
};
const named = (e: LogicElement) => `${definitionOf(e)?.name ?? 'Element'} "${e.name ?? e.id}"`;

/** What is wrong with an element by itself, without looking at its lines. */
function ownProblems(e: LogicElement): string[] {
  const definition = definitionOf(e);
  if (!definition) return [`${named(e)} is of the kind "${(e as { kind: string }).kind}", which a logic block does not have. Use a code block for it.`];
  const checks = Object.values<(options: LogicElement) => string | undefined>(definition.options);
  return checks.flatMap((check) => { const wrong = check(e); return wrong ? [`${named(e)} ${wrong}`] : []; });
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

  for (const p of [...logic.inputs, ...logic.outputs]) {
    const wrong = typeWrong(p) ?? lengthWrong(p);
    if (wrong) { broken.add(`port ${p.id}`); say(p.id, `Port "${p.name}" ${wrong}`); }
  }
  for (const e of logic.elements) for (const text of ownProblems(e)) { broken.add(e.id); say(e.id, text); }

  const feeds = new Map<string, (Source | undefined)[]>(logic.elements.map((e) => [e.id, Array.from({ length: portsOf(e) }, () => undefined)]));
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
      say(about, `${named(e)} ${definitionOf(e)?.noPort?.(to.at) ?? `has no port ${to.at}.`}`);
    } else if (ports[to.at - 1]) say(about, `Port ${to.at} of ${named(e)} has two lines. It can have one.`);
    else ports[to.at - 1] = from;
  }

  const order = dataOrder(logic.elements, feeds);
  if (order.loop.length) say(order.loop[0].id, `There is a loop without a unit delay: ${[...order.loop, order.loop[0]].map(named).join(' → ')}. Put a unit delay into it.`);

  const shapes = new Map<string, Shape>();
  const delayed = (e: LogicElement) => definitionOf(e)?.memory?.delayed;
  // An element that gives what it held states what that is, so those who read it need not wait for it.
  for (const e of logic.elements) if (!broken.has(e.id)) { const shape = delayed(e)?.(e); if (shape) shapes.set(e.id, shape); }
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
    const gives = definitionOf(e)!.gives(all as Fed[], e, named(e));
    if (typeof gives === 'string') say(e.id, gives); else shapes.set(e.id, gives);
  };
  // What such an element reads can come after it, so it is checked last.
  for (const e of order.elements) if (!delayed(e)) check(e);
  for (const e of order.elements) if (delayed(e)) check(e);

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
    const time = definitionOf(e)?.time?.(e);
    if (time === undefined) return [];
    if (dt === undefined) return [{ about: e.id, text: `${named(e)} needs the rate of the block. Give the block a rate.` }];
    // Divided here, because a time that is far too long has no number of steps.
    return time / dt > MOST_STEPS ? [{ about: e.id, text: `${named(e)} takes more than 100 million steps. Use a shorter time or a lower rate.` }] : [];
  });
}

/** All that is wrong with a logic diagram. An empty list means that it can be worked out. */
export function logicProblems(logic: Logic, dt: number | undefined): Problem[] {
  return [...prepare(logic).problems, ...timeProblems(logic, dt)];
}
