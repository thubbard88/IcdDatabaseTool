import { BASIC_TYPES } from '../model/types';
import type { BlockEnumValue, BlockPort, BlockType, DataType, Design, LogicElement, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { sameUnit } from '../units';
import { blockById, blockOfPort, blocksOf, portById, type BlockLine } from './find';
import type { ValueType } from './logic/basics';

/**
 * What a line carries (section 8 of docs/design/software-blocks.md): its kind, its type in words, and whether both ends agree.
 *
 * After a Git merge a line can come from nothing, and a type can hold itself. Nothing here hangs or throws on that.
 */

type WithBlocks = Pick<Design, 'blocks' | 'blockTypes'>;

const NO_TYPES: BlockType[] = [];
const typesById = once((types: BlockType[]) => {
  const byId = new Map<string, BlockType>();
  // Of two with one ID, which only damaged data has, the first counts.
  for (const t of types) if (!byId.has(t.id)) byId.set(t.id, t);
  return byId;
});

export const typeById = (p: WithBlocks, id: string): BlockType | undefined => typesById(p.blockTypes ?? NO_TYPES).get(id);

const isBasic = (base: string): boolean => (BASIC_TYPES as readonly string[]).includes(base);
const baseText = (p: WithBlocks, base: string): string => (isBasic(base) ? base : (typeById(p, base)?.name ?? 'a type that is gone'));

/** The text after the colon: double, uint8[64], NavState. */
export function typeText(p: WithBlocks, type: DataType | undefined): string {
  if (!type) return 'no type';
  return baseText(p, type.base) + (type.length === undefined ? '' : `[${type.length}]`);
}

/** The value of an enumeration that has this name. */
export function valueOf(p: WithBlocks, type: DataType, name: string): BlockEnumValue | undefined {
  const held = typeById(p, type.base);
  return held?.kind === 'enum' ? held.values?.find((v) => v.name === name) : undefined;
}

/**
 * The words of src/core/units.ts for a stored type, which the chart and logic evaluators use. This is the one place that turns
 * one into the other. Of an array, the word for one element. Undefined for a struct, an enumeration or an opaque type.
 */
export function valueTypeOf(_p: WithBlocks, type: DataType | undefined): ValueType | undefined {
  if (!type || !isBasic(type.base)) return undefined;
  if (type.base === 'bool') return 'boolean';
  if (type.base === 'float') return 'float32';
  if (type.base === 'double') return 'float64';
  return type.base as ValueType;
}

/** Whether a struct is a member of itself, directly or through other structs. */
export function holdsItself(p: WithBlocks, typeId: string): boolean {
  const seen = new Set<string>();
  const left = [typeId];
  while (left.length) {
    const type = typeById(p, left.pop()!);
    if (type?.kind !== 'struct') continue;
    for (const m of type.members ?? []) {
      if (m.type.base === typeId) return true;
      if (!seen.has(m.type.base)) { seen.add(m.type.base); left.push(m.type.base); }
    }
  }
  return false;
}

const elementsById = once((blocks: SoftwareBlock[]) => {
  const byId = new Map<string, LogicElement>();
  for (const b of blocks) for (const e of b.logic?.elements ?? []) if (!byId.has(e.id)) byId.set(e.id, e);
  return byId;
});

export const elementById = (p: WithBlocks, id: string): LogicElement | undefined => elementsById(blocksOf(p)).get(id);

/** The line with this ID, as linesOf gives it, without knowing the block that it is drawn in. */
export function lineAt(p: WithBlocks, lineId: string): BlockLine | undefined {
  const port = portById(p, lineId);
  if (port) {
    if (port.calls !== undefined) return { id: lineId, from: lineId, to: port.calls, call: true };
    return port.call || port.from === undefined ? undefined : { id: lineId, from: port.from, to: lineId, call: false };
  }
  const [, elementId, number] = /^(.+-E\d+)\.(\d+)$/.exec(lineId) ?? [];
  const from = elementId === undefined ? undefined : elementById(p, elementId)?.from?.[number];
  return from === undefined ? undefined : { id: lineId, from, to: elementId, call: false };
}

/** The type of what a port gives or takes. A code block that passes on has the type of that in port. */
export function typeOfPort(p: WithBlocks, port: BlockPort): DataType | undefined {
  if (port.direction !== 'out' || port.passesOn === undefined) return port.type;
  const block = blockById(p, blockOfPort(port.id) ?? '');
  if (block?.kind !== 'code') return port.type;
  return block.ports.find((x) => x.id === port.passesOn && x.direction === 'in')?.type;
}

export type LineKind = 'scalar' | 'array' | 'struct' | 'call' | 'opaque' | 'unknown';

function kindOfType(p: WithBlocks, type: DataType | undefined): LineKind {
  if (!type) return 'unknown';
  if (type.length !== undefined) return 'array';
  if (isBasic(type.base)) return 'scalar';
  const kind = typeById(p, type.base)?.kind;
  return kind === 'enum' ? 'scalar' : (kind ?? 'unknown');
}

/**
 * The kind of a line, by the port that it comes from. Between two elements of a logic block it is not known here: the logic
 * diagram works that out. From an element to a port, it is that of the port.
 */
export function kindOf(p: WithBlocks, lineId: string): LineKind {
  const line = lineAt(p, lineId);
  if (!line) return 'unknown';
  if (line.call) return 'call';
  const port = portById(p, line.from) ?? (elementById(p, line.from) ? portById(p, line.to) : undefined);
  if (!port) return 'unknown';
  return port.call ? 'call' : kindOfType(p, typeOfPort(p, port));
}

const unitText = (unit: string | undefined): string => unit?.trim() || 'no unit';

/** What differs between two types, as short sentences. */
function differences(p: WithBlocks, a: DataType, b: DataType): string[] {
  const out: string[] = [];
  const say = (what: string, x: string | number, y: string | number) => out.push(`${what}: ${x} and ${y}.`);
  const [kindA, kindB] = [kindOfType(p, a), kindOfType(p, b)];
  if (kindA !== kindB && kindA !== 'unknown' && kindB !== 'unknown') say('Kind', kindA, kindB);
  if (a.base !== b.base) {
    const [x, y] = [typeById(p, a.base)?.kind, typeById(p, b.base)?.kind];
    say(x === 'struct' && y === 'struct' ? 'Struct' : x === 'enum' && y === 'enum' ? 'Enumeration' : 'Type', baseText(p, a.base), baseText(p, b.base));
  }
  if (a.length !== b.length) say('Length', a.length ?? 'none', b.length ?? 'none');
  const [unitA, unitB] = [a.unit?.trim() ?? '', b.unit?.trim() ?? ''];
  if (unitA !== unitB && !(unitA && unitB && sameUnit(unitA, unitB))) say('Unit', unitText(unitA), unitText(unitB));
  return out;
}

/** What differs between the signatures of two call ports. Names of parameters do not matter, their order does. */
function callDifferences(p: WithBlocks, a: BlockPort, b: BlockPort): string[] {
  if (!a.call || !b.call) return a.call || b.call ? ['One end is a call port and the other is not.'] : [];
  const inOrder = (port: BlockPort) => [...port.call!.parameters].sort((x, y) => x.place - y.place || (x.id < y.id ? -1 : 1));
  const [x, y] = [inOrder(a), inOrder(b)];
  if (x.length !== y.length) return [`Number of parameters: ${x.length} and ${y.length}.`];
  const out = x.flatMap((one, i) => [
    ...(one.direction === y[i].direction ? [] : [`Direction: ${one.direction} and ${y[i].direction}.`]),
    ...differences(p, one.type, y[i].type),
  ].map((text) => `Parameter ${i + 1}. ${text}`));
  const [back, other] = [a.call.returns, b.call.returns];
  if (back && other) out.push(...differences(p, back, other).map((text) => `Result. ${text}`));
  else if (back || other) out.push(`Result: ${typeText(p, back)} and ${typeText(p, other)}.`);
  return out;
}

const portName = (p: WithBlocks, port: BlockPort): string => `${blockById(p, blockOfPort(port.id) ?? '')?.name ?? 'a block that is gone'}.${port.name}`;

/**
 * Why the two ends of a line do not agree, in words. Undefined when they do. Also undefined for a line to or from an element of
 * a logic block, and for one with an end that is gone: the checks of the logic diagram and of the places of lines say those.
 */
export function disagreement(p: WithBlocks, lineId: string): string | undefined {
  const line = lineAt(p, lineId);
  if (!line) return undefined;
  const [from, to] = [portById(p, line.from), portById(p, line.to)];
  if (!from || !to) return undefined;
  const start = `The line from ${portName(p, from)} to ${portName(p, to)}`;
  if (line.call || from.call || to.call) {
    const found = callDifferences(p, from, to);
    // A call line between two ports of which neither has a signature.
    if (!from.call && !to.call) return `${start}: neither end is a call port.`;
    return found.length ? `${start} has ends that differ. ${found.join(' ')}` : undefined;
  }
  const ends = [from, to].map((port) => ({ port, type: typeOfPort(p, port) }));
  const bad = ends.flatMap(({ port, type }) => {
    if (!type) return [`${portName(p, port)} has no type yet.`];
    return !isBasic(type.base) && !typeById(p, type.base) ? [`${portName(p, port)} has a type that is gone.`] : [];
  });
  if (bad.length) return `${start} cannot be checked. ${bad.join(' ')}`;
  const found = differences(p, ends[0].type!, ends[1].type!);
  return found.length ? `${start} has ends that differ. ${found.join(' ')}` : undefined;
}
