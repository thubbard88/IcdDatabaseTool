import { portById, blockOfPort, blockById } from '../../../core/blocks/find';
import { nameOf } from '../../../core/blocks/names';
import { rateOf } from '../../../core/blocks/order';
import { disagreement, kindOf, typeById, typeOfPort, typeText, elementById, type LineKind } from '../../../core/blocks/types';
import { definitionOf } from '../../../core/blocks/logic/elements';
import { BASIC_TYPES } from '../../../core/model/types';
import type { BlockItem } from '../../../core/targets';
import type { BlockKind, BlockPort, DataType, Project, SoftwareBlock } from '../../../core/model/types';
import type { BlockLine } from '../../../core/blocks/find';

/** What the screen Blocks says of blocks, ports and lines. No React, and no ID where there is a name. */

export const KIND: Record<BlockKind, string> = { parent: 'parent block', code: 'code block', chart: 'chart block', logic: 'logic block' };
/** The kinds of which the inside is a diagram of its own, which a double click, Enter and the menu open. */
export const OPENS: ReadonlySet<BlockKind> = new Set<BlockKind>(['parent', 'logic']);
export const LINE_KIND: Record<LineKind, string> = { scalar: 'one value', array: 'array', struct: 'struct', call: 'function call', opaque: 'opaque type', unknown: 'not known, as there is no type' };
export const direction = (port: Pick<BlockPort, 'direction'>) => (port.direction === 'in' ? 'in port' : 'out port');

/** double, deg · uint8[64] · NavState */
export const typeWords = (p: Project, type: DataType | undefined) => typeText(p, type) + (type?.unit ? `, ${type.unit}` : '');

/** A port or an element at the end of a line: nav_filter.pitch. */
export function endName(p: Project, id: string): string {
  const port = portById(p, id);
  if (port) return `${blockById(p, blockOfPort(id)!)!.name}.${port.name}`;
  const element = elementById(p, id);
  if (!element) return 'a port that is gone';
  const block = blockById(p, id.slice(0, id.lastIndexOf('-')));
  return `${block?.name ?? 'a block that is gone'}, ${element.name ?? definitionOf(element)?.name ?? `${element.kind} element`}`;
}

/** The signal name as a line shows it: <name> where it arrived from upstream. */
export function signalName(p: Project, line: BlockLine): string {
  if (line.call) return 'call';
  const name = nameOf(p, line.id);
  return !name ? 'no name' : name.upstream ? `<${name.name}>` : name.name;
}

/** The type of what a line carries, by the port that it comes from, or else the one that it goes to. */
export function lineType(p: Project, line: BlockLine): string {
  if (line.call) return 'function call';
  const port = portById(p, line.from) ?? portById(p, line.to);
  return port ? typeWords(p, typeOfPort(p, port)) : 'set inside the logic diagram';
}

/** How a line of each kind is drawn (section 1 of docs/design/software-blocks.md). The page gives opaque types no form of their own. */
export const FORM: Record<LineKind, string> = {
  scalar: 'thin line', array: 'thick line', struct: 'two thin lines with a dashed centre', call: 'dashed line', opaque: 'thin line', unknown: 'thin line',
};

export interface LineFacts {
  kind: LineKind;
  /** As the line shows it, <name> downstream. A call has no signal. */
  name?: string;
  /** The text after the colon: double, uint8[64], NavState. */
  type: string;
  /** What the small boxes in front of the port say, with the sentence for each. A rate change between equal rates has no word. */
  marks: { word: string; text: string }[];
  /** Where the two ends do not agree. */
  wrong?: { word: string; text: string };
}

/**
 * The rate at which the value of a line is made, as far as the drawing of one parent shows it: a code block that hands a
 * signal on does no work for it, so what feeds it counts.
 */
function madeAt(p: Project, from: string): { rate?: number; handedOn: boolean } {
  const seen = new Set<string>();
  let at = from;
  for (;;) {
    const port = portById(p, at);
    const block = port && blockById(p, blockOfPort(at)!);
    if (!port || !block) return { handedOn: seen.size > 0 };
    if (port.direction === 'out' && block.kind === 'code' && port.passesOn !== undefined) {
      const source = block.ports.find((x) => x.id === port.passesOn && x.direction === 'in')?.from;
      // Nothing feeds it, or the way goes round in a circle: nothing makes the value.
      if (source === undefined || seen.has(at)) return { handedOn: true };
      seen.add(at);
      at = source;
      continue;
    }
    return { rate: rateOf(p, block.id), handedOn: seen.size > 0 };
  }
}

/** The word of a rate change follows from the rates, and is not stored (section 5 of the design page, "Two rates"). */
function rateMark(p: Project, line: BlockLine): { word: string; text: string } {
  const { rate: made, handedOn } = madeAt(p, line.from);
  const owner = blockOfPort(line.to);
  const read = owner === undefined ? undefined : rateOf(p, owner);
  if (made === undefined || read === undefined) return { word: '', text: 'rate change: a rate is not set, so it is not known if the value is held or sampled' };
  if (Math.abs(made - read) <= 1e-9 * Math.max(made, read)) {
    return { word: '', text: handedOn ? 'rate change: the block that makes the value and the block that reads it have one rate' : 'rate change between two equal rates. It is not needed' };
  }
  return made < read
    ? { word: 'hold', text: 'hold: the receiver sees the last value until there is a new one' }
    : { word: 'sample', text: 'sample: the receiver sees the newest value when it runs. A value that is there for one step only can be lost' };
}

/** Whether the type of an end is set, and is there. A call port has a signature instead. */
function hasType(p: Project, port: BlockPort | undefined): boolean {
  if (port?.call) return true;
  const base = port && typeOfPort(p, port)?.base;
  return base !== undefined && ((BASIC_TYPES as readonly string[]).includes(base) || typeById(p, base) !== undefined);
}

/** All that a line says, the same on the drawing, in the list and in the inspector. */
export function lineFacts(p: Project, line: BlockLine): LineFacts {
  const from = portById(p, line.from);
  const to = portById(p, line.to);
  const type = from ?? to;
  const marks: LineFacts['marks'] = [];
  if (!line.call && to?.delayed) marks.push({ word: 'delay', text: 'delay: reads the value of the last step' });
  if (!line.call && from && to?.rateChange) marks.push(rateMark(p, line));
  const text = disagreement(p, line.id);
  const calls = line.call || !!from?.call || !!to?.call;
  return {
    kind: kindOf(p, line.id),
    ...(line.call ? {} : { name: signalName(p, line) }),
    type: line.call ? 'function call' : type ? typeText(p, typeOfPort(p, type)) : 'no type',
    marks,
    ...(text === undefined ? {} : { wrong: { word: calls ? 'ends differ' : hasType(p, from) && hasType(p, to) ? 'types differ' : 'not checked', text } }),
  };
}

/** A stored first value: the ID of a value of an enumeration is said as Mode::Standby. */
export function valueWords(p: Project, type: DataType | undefined, value: string): string {
  if (/^ICD-BTY-/.test(value)) {
    // The type of the port can be another one by now. The value has its name all the same.
    for (const t of p.blockTypes ?? []) for (const v of t.values ?? []) if (v.id === value) return `${t.name}::${v.name}`;
    return 'a value that is gone';
  }
  return type?.length === undefined ? value : `${value}, for each element`;
}

/** What a port without a first value of its own begins with (section 3 of docs/design/software-blocks.md). */
export function notSetWords(p: Project, type: DataType | undefined): string {
  if (!type) return 'not set';
  const held = typeById(p, type.base);
  const each = type.length === undefined ? '' : ', for each element';
  if (held?.kind === 'enum') {
    const zero = held.values?.find((v) => v.number === '0');
    return zero ? `not set, so ${held.name}::${zero.name}${each}` : `not set, and ${held.name} has no value with the number 0`;
  }
  if (held) return `not set, so as type ${held.name} begins${each}`;
  if (!(BASIC_TYPES as readonly string[]).includes(type.base)) return 'not set';
  return `not set, so ${type.base === 'bool' ? 'false' : '0'}${each}`;
}

/** "25 Hz", or what follows: "100 Hz, as its parent". */
export function rateWords(p: Project, block: SoftwareBlock): string {
  if (block.rateHz !== undefined) return `${block.rateHz} Hz`;
  if (block.parent === undefined) return 'not set';
  const rate = rateOf(p, block.id);
  return rate === undefined ? 'not set' : `${rate} Hz, as its parent`;
}

export function itemName(p: Project, found: BlockItem): string {
  switch (found.kind) {
    case 'block': return found.block.name;
    case 'port': return `${found.block.name}.${found.port.name}`;
    case 'line': return `line to ${endName(p, found.line.to)}`;
    default: return found.name;
  }
}
