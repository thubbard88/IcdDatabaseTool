import type { BlockPort, DataType as StoredType, LogicElement as Stored, Project, SoftwareBlock } from '../../model/types';
import { NUMBERS, type Numbers } from '../../newNumbers';
import { alike } from '../../stored/names';
import { sameUnit } from '../../units';
import { blockIds } from '../../usedIds';
import { type Gone, type Result, setInside } from '../edit';
import { blockById } from '../find';
import type { Definition } from './definition';
import { definitionOf, type ElementOptions } from './elements';
import { logicOf } from './record';
import { faceOf, prepare } from './rules';
import { isCount } from './shapeRules';
import type { DataType, Logic, LogicElement, Source } from './types';
import { isEnumeration } from './values';

/**
 * The edits of a logic diagram (#450). As the edits of edit.ts: each gives a new project and keeps all that it does not
 * touch, an edit that changes nothing gives the project itself, and one that has no meaning gives a sentence. What is only
 * wrong in the whole diagram, such as a loop or two types, is said by logicFaults and not refused here.
 *
 * A line is the field `from` of what it feeds. No element is named here: all is asked of its definition.
 */

const refuse = (refused: string): Result => ({ refused });
const NO_BLOCK = 'That logic block is not there any more.';
const NO_ELEMENT = 'That element is not there any more.';

type AnyDefinition = Definition<ElementOptions>;
/** The fields of an element that are no option. */
export type Change = Partial<Omit<Stored, 'id' | 'kind' | 'from'>>;

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The kind of the block that has a diagram. A kind of block, and not of element. */
const LOGIC: SoftwareBlock['kind'] = 'logic';
const logicBlock = (p: Project, blockId: string): SoftwareBlock | undefined => {
  const block = blockById(p, blockId);
  return block?.kind === LOGIC ? block : undefined;
};
export const elementsOf = (block: SoftwareBlock): readonly Stored[] => block.logic?.elements ?? [];

const WORDS: Record<string, string> = { boolean: 'bool', float32: 'float', float64: 'double' };
/** The stored form of what a line carries: the words of the model, and an enumeration by its ID. */
export function storedType({ base, length, unit }: DataType): StoredType {
  return { base: isEnumeration(base) ? base.id : WORDS[base] ?? base, ...(length === undefined ? {} : { length }), ...(unit === undefined ? {} : { unit }) };
}

/** An element by itself as the evaluator sees it, with its type as logicOf makes it. */
function seen(p: Project, element: Stored): LogicElement {
  const probe: SoftwareBlock = { id: 'probe', name: 'probe', kind: 'logic', ports: [], logic: { elements: [element] } };
  return logicOf({ blocks: [probe], blockTypes: p.blockTypes }, probe.id).elements[0];
}

/** How many in ports an element has. Nothing when its option for that is wrong. */
export function portCount(element: { kind: string }): number | undefined {
  const ports = definitionOf(element)?.ports;
  if (typeof ports === 'function') return ports(element as ElementOptions);
  const count = ports === 'inputs' ? (element as { inputs?: unknown }).inputs : ports;
  return count === 0 || isCount(count) ? count : undefined;
}

/** What an element is called in a sentence: its name, or else its face. Never its ID. */
export const calledBy = (p: Project, element: Stored): string => element.name || faceOf(seen(p, element));

const sourceName = (p: Project, block: SoftwareBlock, id: string): string => {
  const element = elementsOf(block).find((e) => e.id === id);
  return element ? calledBy(p, element) : block.ports.find((x) => x.id === id)?.name ?? 'something that is gone';
};
const lineGone = (p: Project, block: SoftwareBlock, id: string, from: string, to: string): Gone => ({ id, what: 'line', text: `The line from ${sourceName(p, block, from)} to ${to}.` });

const withElements = (block: SoftwareBlock, elements: readonly Stored[], ports = block.ports): SoftwareBlock => {
  const { logic: _was, ...rest } = block;
  return { ...rest, ports, ...(elements.length && { logic: { elements: [...elements].sort(byId) } }) };
};
const withElement = (block: SoftwareBlock, was: Stored, is: Stored): SoftwareBlock => withElements(block, elementsOf(block).map((e) => (e === was ? is : e)));

/** A new element, with the options that its definition gives it to begin with. */
export function addElement(p: Project, blockId: string, kind: string, from: Numbers = NUMBERS): Result {
  const block = logicBlock(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const definition = definitionOf({ kind });
  if (!definition) return refuse(`A logic block has no element of the kind "${kind}". Use a code block for it.`);
  const begins = definition.begins as Change & { type?: unknown };
  const id = blockIds(p, from)(`${blockId}-E`);
  const element: Stored = { id, kind, ...structuredClone(begins), ...(begins.type !== undefined && { type: storedType(begins.type as DataType) }) } as Stored;
  const done = setInside(p, withElements(block, [...elementsOf(block), element]));
  return 'refused' in done ? done : { ...done, id };
}

/** The options of an element that are a number or more that a person wrote, each for a type and a unit. */
const NUMBER_OPTIONS = ['value', 'tolerance', 'start'] as const;
const hasNumber = (e: object) => NUMBER_OPTIONS.some((k) => (e as Record<string, unknown>)[k] !== undefined);

/**
 * What arrives at port 1 of an element that has a type and does not state it itself: the type in which a number in it is
 * meant. Nothing where no line says it.
 */
export function fedType(p: Project, blockId: string, elementId: string): (DataType & { name: string }) | undefined {
  const element = elementsOf(blockById(p, blockId) ?? ({} as SoftwareBlock)).find((e) => e.id === elementId);
  const definition = element && definitionOf(element);
  if (!definition || !Object.hasOwn(definition.options, 'type') || definition.memory?.delayed) return undefined;
  const logic = logicOf(p, blockId);
  const line = logic.lines.find((l) => 'element' in l.to && l.to.element === elementId && l.to.at === 1);
  const shape = line && shapeOf(logic, line.from);
  return shape && { ...shape, name: 'element' in line!.from ? 'what arrives at port 1' : logic.inputs.find((x) => x.id === (line!.from as { port: string }).port)!.name };
}

/** What a line from here carries, when that is known. */
export function shapeOf(logic: Logic, source: Source): DataType | undefined {
  return 'port' in source ? logic.inputs.find((x) => x.id === source.port)?.type : prepare(logic).shapes.get(source.element);
}

/** The number as it stands in an element was written for another type or unit than what arrives now. */
export function otherUnit(p: Project, blockId: string, elementId: string): { written: StoredType; arrives: StoredType; from: string } | undefined {
  const element = elementsOf(blockById(p, blockId) ?? ({} as SoftwareBlock)).find((e) => e.id === elementId);
  const fed = element?.type && hasNumber(element) ? fedType(p, blockId, elementId) : undefined;
  if (!fed) return undefined;
  const arrives = storedType(fed);
  const held = element!.type!;
  // A vector of numbers needs its length only when there is a number for each place.
  const base = held.base === arrives.base && sameUnit((held.unit ?? '').trim(), (arrives.unit ?? '').trim());
  return base && (held.length === undefined || held.length === arrives.length) ? undefined : { written: held, arrives, from: fed.name };
}

/** Says that the numbers in an element are right in the type and unit that arrive now. Only a person can know that. */
export function confirmNumbers(p: Project, blockId: string, elementId: string): Result {
  const block = logicBlock(p, blockId);
  const element = block && elementsOf(block).find((e) => e.id === elementId);
  if (!element) return refuse(NO_ELEMENT);
  const differs = otherUnit(p, blockId, elementId);
  if (!differs) return { project: p };
  const next = { ...element, type: differs.arrives };
  const why = optionWrong(p, next, NUMBER_OPTIONS);
  return why ? refuse(why) : setInside(p, withElement(block, element, next));
}

/** What is wrong with these options of an element, as a sentence that names it. */
function optionWrong(p: Project, element: Stored, options: readonly string[]): string | undefined {
  const definition = definitionOf(element) as AnyDefinition;
  const probe = seen(p, element);
  const checks = definition.options as Record<string, (o: LogicElement) => string | undefined>;
  for (const key of options) {
    const wrong = Object.hasOwn(checks, key) ? checks[key](probe) : undefined;
    if (wrong) return `${definition.name}${element.name ? ` "${element.name}"` : ''} ${wrong}`;
  }
  return undefined;
}

/**
 * Sets the name, the description and the options of an element. One that is handed over as undefined is taken away. Ports that the element has
 * no longer lose their lines, which `gone` names.
 *
 * A number that is written takes the type and unit of port 1. A number that stands there for another unit is never taken
 * over: it has to be confirmed or written again.
 */
export function setElement(p: Project, blockId: string, elementId: string, change: Change): Result {
  const block = logicBlock(p, blockId);
  const element = block && elementsOf(block).find((e) => e.id === elementId);
  if (!element) return refuse(NO_ELEMENT);
  const definition = definitionOf(element);
  const next = { ...element } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(change)) {
    if (value === undefined || ((key === 'name' || key === 'description') && value === '')) delete next[key]; else next[key] = value;
  }
  if (!definition) return alike(next, element) ? { project: p } : setInside(p, withElement(block, element, next as unknown as Stored));

  const typed = NUMBER_OPTIONS.filter((k) => Object.hasOwn(change, k) && (change as Record<string, unknown>)[k] !== undefined && Object.hasOwn(definition.options, k));
  const fed = typed.length && !('type' in change) ? fedType(p, blockId, elementId) : undefined;
  if (fed) {
    const differs = otherUnit(p, blockId, elementId);
    const rest = NUMBER_OPTIONS.filter((k) => next[k] !== undefined && !typed.includes(k));
    if (differs && rest.length) return refuse(`${definition.name} has another number that was written for another unit or type than ${fed.name} has. Confirm or change that one first.`);
    next.type = storedType(fed);
  }
  if (typed.length && next.type === undefined && Object.hasOwn(definition.options, 'type')) return refuse(`${definition.name} takes the type and unit of the number from port 1, and nothing with a known type arrives there yet. Join port 1 first.`);
  // A type that only said what a number is goes with the last number.
  if (next.type !== undefined && hasNumber(element) && !hasNumber(next) && !optionWrong(p, { ...next, type: undefined } as unknown as Stored, ['type'])) delete next.type;
  if (alike(next, element)) return { project: p };
  const changed = next as unknown as Stored;
  const why = optionWrong(p, changed, [...Object.keys(change), ...(typed.length ? ['type', ...typed] : [])]);
  if (why) return refuse(why);

  const ports = portCount(changed);
  const gone: Gone[] = [];
  if (ports !== undefined && element.from) {
    const kept = Object.entries(element.from).filter(([at]) => !(Number(at) > ports));
    for (const [at, from] of Object.entries(element.from)) if (Number(at) > ports) gone.push(lineGone(p, block, `${element.id}.${at}`, from, `port ${at} of ${calledBy(p, element)}`));
    if (gone.length) { if (kept.length) changed.from = Object.fromEntries(kept); else delete changed.from; }
  }
  return setInside(p, withElement(block, element, changed), { gone });
}

/** Removes elements with all lines to and from them. */
export function removeElements(p: Project, blockId: string, ids: readonly string[]): Result {
  const block = logicBlock(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const out = new Set(elementsOf(block).filter((e) => ids.includes(e.id)).map((e) => e.id));
  if (!out.size) return refuse(NO_ELEMENT);
  const gone: Gone[] = [];
  const name = (id: string) => sourceName(p, block, id);
  const elements = elementsOf(block).flatMap((e): Stored[] => {
    if (out.has(e.id)) {
      gone.push({ id: e.id, what: 'block', text: `Element ${name(e.id)}.` });
      for (const [at, from] of Object.entries(e.from ?? {})) gone.push(lineGone(p, block, `${e.id}.${at}`, from, `port ${at} of ${name(e.id)}`));
      return [];
    }
    const lines = Object.entries(e.from ?? {});
    const kept = lines.filter(([, from]) => !out.has(from));
    if (kept.length === lines.length) return [e];
    for (const [at, from] of lines.filter(([, from]) => out.has(from))) gone.push(lineGone(p, block, `${e.id}.${at}`, from, `port ${at} of ${name(e.id)}`));
    const { from: _was, ...rest } = e;
    return [{ ...rest, ...(kept.length && { from: Object.fromEntries(kept) }) }];
  });
  const ports = block.ports.map((x): BlockPort => {
    if (x.from === undefined || !out.has(x.from)) return x;
    gone.push(lineGone(p, block, x.id, x.from, x.name));
    const { from: _was, rateChange: _mark, ...rest } = x;
    return rest;
  });
  return setInside(p, withElements(block, elements, ports), { gone, drawn: [...out] });
}

/** Where a line of a logic diagram ends: a port of an element, counted from 1, or an out port of the block. */
export type End = { element: string; at: number } | { port: string };

/** Joins an in port or an element to a port. A line that the port has already is replaced, as a port has one line. */
export function joinLogic(p: Project, blockId: string, sourceId: string, to: End): Result {
  const block = logicBlock(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const source = elementsOf(block).find((e) => e.id === sourceId);
  const port = block.ports.find((x) => x.id === sourceId);
  if (!source && !port) return refuse('What the line should come from is not there any more.');
  if (port && (port.call || port.direction !== 'in')) return refuse(`Port ${port.name} is no in port. A line begins at an in port or at an element.`);
  if ('port' in to) {
    const end = block.ports.find((x) => x.id === to.port);
    if (!end) return refuse('That port is not there any more.');
    if (end.call || end.direction !== 'out') return refuse(`Port ${end.name} is no out port. A line ends at an out port or at a port of an element.`);
    if (end.from === sourceId) return { project: p };
    return setInside(p, { ...block, ports: block.ports.map((x) => (x === end ? { ...x, from: sourceId } : x)) });
  }
  const element = elementsOf(block).find((e) => e.id === to.element);
  if (!element) return refuse(NO_ELEMENT);
  const ports = portCount(element) ?? 0;
  if (!Number.isInteger(to.at) || to.at < 1 || to.at > ports) return refuse(`${calledBy(p, element)} ${definitionOf(element)?.noPort?.(to.at) ?? `has no port ${to.at}.`}`);
  if (element.from?.[to.at] === sourceId) return { project: p };
  const from = Object.fromEntries(Object.entries<string>({ ...element.from, [to.at]: sourceId }).sort(([a], [b]) => Number(a) - Number(b)));
  return setInside(p, withElement(block, element, { ...element, from }));
}

/** Takes the line of one port away. Its ID is "<element ID>.<port number>", or that of the out port. */
export function removeLogicLine(p: Project, blockId: string, lineId: string): Result {
  const block = logicBlock(p, blockId);
  if (!block) return refuse(NO_BLOCK);
  const port = block.ports.find((x) => x.id === lineId);
  if (port?.from !== undefined) {
    const { from, rateChange: _mark, ...rest } = port;
    return { ...setInside(p, { ...block, ports: block.ports.map((x) => (x === port ? rest : x)) }), gone: [lineGone(p, block, lineId, from, port.name)] };
  }
  const [, id, at] = /^(.*)\.([^.]+)$/.exec(lineId) ?? [];
  const element = elementsOf(block).find((e) => e.id === id);
  const from = element?.from?.[at];
  if (!element || from === undefined) return refuse('That line is not there any more.');
  const { [at]: _was, ...left } = element.from!;
  const { from: _from, ...rest } = element;
  const next: Stored = Object.keys(left).length ? { ...rest, from: left } : rest;
  return { ...setInside(p, withElement(block, element, next)), gone: [lineGone(p, block, lineId, from, `port ${at} of ${calledBy(p, element)}`)] };
}

/**
 * The text that is stored for what a person typed into an option that holds numbers: a value of an enumeration by its ID.
 * Without the type it is taken as it is.
 */
export function storedText(p: Project, type: StoredType | undefined, text: string): string {
  const held = p.blockTypes?.find((t) => t.id === type?.base);
  const value = held?.values?.find((v) => v.name === text || `${held.name}::${v.name}` === text);
  return value?.id ?? text;
}
