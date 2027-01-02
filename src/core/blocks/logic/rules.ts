import { once } from '../../once';
import { MAX_STEPS, stepsOf } from '../steps';
import type { Fed } from './definition';
import { definitionOf } from './elements';
import { byId, dataOrder, type Feeds } from './order';
import { carries, isCount, stated, typeWrong } from './shapeRules';
import type { DataType, Logic, LogicElement, LogicPort, Source } from './types';
import { typeName } from './values';

export type LogicFaultKind =
  | 'same-id' | 'port-type' | 'element-type' | 'unknown-element' | 'option' | 'line-end' | 'two-lines' | 'no-line' | 'loop' | 'types' | 'number-out'
  | 'no-rate' | 'wrong-rate' | 'time-too-long';

/** In the form of ChartFault (#445). One cause gives one fault. checks/logic.ts makes findings of them. */
export interface LogicFault {
  kind: LogicFaultKind;
  /** The permanent IDs of the elements or ports that it is about. */
  about: string[];
  text: string;
  /** The diagram has no clear meaning with it, so it is not worked out. So far this is so for all of them. */
  stops: boolean;
}

const portsOf = (e: LogicElement): number => {
  const ports = definitionOf(e)?.ports ?? 0;
  if (typeof ports === 'function') return ports(e);
  if (ports !== 'inputs') return ports;
  const { inputs } = e as { inputs?: unknown };
  return isCount(inputs) ? inputs : 0;
};
/** Its face, when every option is right. */
function rightFace(e: LogicElement): string | undefined {
  const definition = definitionOf(e);
  const checks = Object.values<(options: LogicElement) => string | undefined>(definition?.options ?? {});
  return definition && checks.every((check) => !check(e)) ? definition.face(e) : undefined;
}
/** For a sentence: by its name, else by its face. A stored ID says nothing to a person. */
const named = (e: LogicElement) => {
  const own = e.name ?? (/^ICD-/.test(e.id) ? rightFace(e) : e.id);
  return `${definitionOf(e)?.name ?? 'Element'}${own === undefined ? '' : ` "${own}"`}`;
};

/** What is wrong with an element by itself, without looking at its lines. */
function ownFaults(e: LogicElement): [LogicFaultKind, string][] {
  const definition = definitionOf(e);
  if (!definition) return [['unknown-element', `${named(e)} is of the kind "${(e as { kind: string }).kind}", which a logic block does not have. Use a code block for it.`]];
  const checks = Object.entries<(options: LogicElement) => string | undefined>(definition.options);
  return checks.flatMap(([option, check]): [LogicFaultKind, string][] => { const wrong = check(e); return wrong ? [[option === 'type' ? 'element-type' : 'option', `${named(e)} ${wrong}`]] : []; });
}

/** The short text on an element in a diagram. With a wrong option it is the name, so that every diagram can be drawn. */
export function faceOf(e: LogicElement): string {
  const definition = definitionOf(e);
  return !definition ? String((e as { kind: unknown }).kind) : ownFaults(e).length ? definition.name : definition.face(e);
}

export interface Prepared {
  faults: readonly LogicFault[];
  /** In the order in which they are worked out. */
  elements: readonly LogicElement[];
  feeds: Feeds;
  /** What each element gives, by its ID. */
  shapes: ReadonlyMap<string, DataType>;
  /** What goes to each port of the block that gives a value, by the ID of the port. */
  ends: ReadonlyMap<string, Source>;
}

/**
 * All that follows from the diagram alone. It is kept for one diagram, so a diagram is never changed in place. All lists
 * are read in the order of the IDs, so the place in a list changes neither the order nor the faults.
 */
export const prepare = once((given: Logic): Prepared => {
  const logic: Logic = { inputs: byId(given.inputs), outputs: byId(given.outputs), elements: byId(given.elements), lines: byId(given.lines) };
  const faults: LogicFault[] = [];
  const say = (kind: LogicFaultKind, about: string, text: string) => { faults.push({ kind, about: [about], text, stops: true }); };

  const twice = (list: readonly { id: string }[], what: string) => {
    for (const id of new Set(byId(list).map((x) => x.id).filter((x, i, all) => i > 0 && all[i - 1] === x))) say('same-id', id, `Two ${what} have the ID "${id}". Each needs its own.`);
  };
  twice([...logic.inputs, ...logic.outputs], 'ports of the block');
  twice(logic.elements, 'elements');
  // An element or a port that is there twice has its lines twice.
  if (!faults.length) twice(logic.lines, 'lines');
  // With an ID that means two things, nothing else can be said for certain.
  if (faults.length) return { faults, elements: [], feeds: new Map(), shapes: new Map(), ends: new Map() };

  const into = new Map(logic.inputs.map((p) => [p.id, p]));
  const outOf = new Map(logic.outputs.map((p) => [p.id, p]));
  const elementOf = new Map(logic.elements.map((e) => [e.id, e]));
  /** Those with a fault of their own. What follows from it is not said as well. */
  const broken = new Set<string>();

  for (const p of [...logic.inputs, ...logic.outputs]) {
    const wrong = typeWrong(p.type);
    if (wrong) { broken.add(`port ${p.id}`); say('port-type', p.id, `Port "${p.name}" ${wrong}`); }
  }
  for (const e of logic.elements) for (const [kind, text] of ownFaults(e)) { broken.add(e.id); say(kind, e.id, text); }

  /** The ports with a line that begins nowhere. That is said, so it is not said too that they have no line. */
  const cut = new Set<string>();
  const feeds = new Map<string, (Source | undefined)[]>(logic.elements.map((e) => [e.id, Array.from({ length: portsOf(e) }, () => undefined)]));
  const ends = new Map<string, Source>();
  for (const { from, to } of logic.lines) {
    const about = 'port' in to ? to.port : to.element;
    const end = outOf.get(about), e = elementOf.get(about);
    if ('port' in to ? !end : !e) { say('line-end', about, `A line ends at "${about}", which is not there.`); continue; }
    if ('port' in from ? !into.has(from.port) : !elementOf.has(from.element)) {
      const start = 'port' in from ? outOf.get(from.port)?.name : undefined;
      say('line-end', about, `${'port' in to ? `Port "${end!.name}"` : `${Number.isInteger(to.at) ? `Port ${to.at}` : 'A port'} of ${named(e!)}`} has a line ${start === undefined ? 'that begins at no in port and no element of the block.' : `from "${start}", which is an out port.`} Draw the line again.`);
      cut.add('port' in to ? about : `${about}.${to.at}`);
      continue;
    }
    if ('port' in to) {
      if (ends.has(to.port)) say('two-lines', about, `Port "${end!.name}" has two lines. It can have one.`);
      else ends.set(to.port, from);
      continue;
    }
    if (broken.has(about)) continue;
    const ports = feeds.get(about)!;
    if (!Number.isInteger(to.at) || to.at < 1 || to.at > ports.length) {
      say('line-end', about, `${named(e!)} ${Number.isInteger(to.at) ? definitionOf(e!)?.noPort?.(to.at) ?? `has no port ${to.at}.` : 'has a line to a port without a number.'}`);
    } else if (ports[to.at - 1]) say('two-lines', about, `Port ${to.at} of ${named(e!)} has two lines. It can have one.`);
    else ports[to.at - 1] = from;
  }

  const order = dataOrder(logic.elements, feeds);
  if (order.loop.length) say('loop', order.loop[0].id, `There is a loop without a unit delay: ${[...order.loop, order.loop[0]].map(named).join(' → ')}. Put a unit delay into it.`);

  const shapes = new Map<string, DataType>();
  const delayed = (e: LogicElement) => definitionOf(e)?.memory?.delayed;
  // An element that gives what it held states what that is, so those who read it need not wait for it.
  for (const e of logic.elements) if (!broken.has(e.id)) { const shape = delayed(e)?.(e); if (shape) shapes.set(e.id, shape); }
  const fed = (s: Source): Fed | undefined => {
    if ('port' in s) { const p = into.get(s.port)!; return broken.has(`port ${p.id}`) ? undefined : { ...stated(p.type!), name: `"${p.name}"` }; }
    const shape = shapes.get(s.element);
    return shape && { ...shape, name: named(elementOf.get(s.element)!) };
  };
  for (const e of logic.elements) if (!broken.has(e.id)) {
    const open = feeds.get(e.id)!.flatMap((s, i) => (s || cut.has(`${e.id}.${i + 1}`) ? [] : [i + 1]));
    if (open.length) say('no-line', e.id, `${open.length === 1 ? `Port ${open[0]}` : open.length === 2 ? `Ports ${open.join(' and ')}` : `${open.length} ports`} of ${named(e)} ${open.length === 1 ? 'has' : 'have'} no line.`);
  }
  const check = (e: LogicElement) => {
    if (broken.has(e.id)) return;
    const all = feeds.get(e.id)!.map((s) => s && fed(s));
    if (all.some((f) => !f)) return;
    const gives = definitionOf(e)!.gives(all as Fed[], e, named(e));
    if (typeof gives === 'string') say('types', e.id, gives); else shapes.set(e.id, gives);
  };
  // What such an element reads can come after it, so it is checked last.
  for (const e of order.elements) if (!delayed(e)) check(e);
  for (const e of order.elements) if (delayed(e)) check(e);

  for (const p of logic.outputs) if (!cut.has(p.id)) endFaults(p, ends.get(p.id), fed).forEach(([kind, text]) => say(kind, p.id, text));
  return { faults, elements: order.elements, feeds, shapes, ends };
});

/** A logic block gives booleans only. This keeps it a monitor: a control law is a code block. */
function endFaults(p: LogicPort, from: Source | undefined, fed: (s: Source) => Fed | undefined): [LogicFaultKind, string][] {
  const it = `Port "${p.name}"`;
  if (typeWrong(p.type)) return [];
  const f = from && fed(from);
  const other = [p.type!, f].find((x) => x && x.base !== 'boolean');
  if (other) return [['number-out', `${it} gives ${typeof other.base === 'string' ? `a number (${other.base})` : `a value of ${typeName(other.base)}`}. A logic block gives only booleans. Compare ${typeof other.base === 'string' ? 'the number with a limit' : 'it with one of its values'}, or use a code block.`]];
  if (!from) return [['no-line', `${it} has no line.`]];
  const wrong = f && carries(it, p.type!, f);
  return wrong ? [['types', wrong]] : [];
}

/** What is wrong with the times, which depends on the step of the block. Without a rate the block has no step. */
function timeFaults(logic: Logic, dt: number | undefined): LogicFault[] {
  if (dt !== undefined && !(Number.isFinite(dt) && dt > 0)) return [{ kind: 'wrong-rate', about: [], text: `The step time of the block is ${dt} s. It must be a number above 0. Give the block another rate.`, stops: true }];
  // A time that is wrong by itself is said already.
  const timed = byId(logic.elements).filter((e) => definitionOf(e)?.time && !ownFaults(e).length);
  if (dt === undefined) return timed.length ? [{ kind: 'no-rate', about: timed.map((e) => e.id), text: `${timed.length === 1 ? `${named(timed[0])} needs` : `${timed.length} elements need`} the rate of the block. Give the block a rate.`, stops: true }] : [];
  return timed.flatMap((e): LogicFault[] => {
    return stepsOf(definitionOf(e)!.time!(e), dt) > MAX_STEPS ? [{ kind: 'time-too-long', about: [e.id], text: `${named(e)} takes more than 100 million steps. Use a shorter time or a lower rate.`, stops: true }] : [];
  });
}

/** All that is wrong with a logic diagram. An empty list means that it can be worked out. dt is left out when the block has no rate. */
export function logicFaults(logic: Logic, dt: number | undefined): LogicFault[] {
  return [...prepare(logic).faults, ...timeFaults(logic, dt)];
}
