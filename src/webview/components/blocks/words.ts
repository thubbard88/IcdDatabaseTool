import { portById, blockOfPort, blockById } from '../../../core/blocks/find';
import { nameOf } from '../../../core/blocks/names';
import { rateOf } from '../../../core/blocks/order';
import { typeById, typeOfPort, typeText, elementById, type LineKind } from '../../../core/blocks/types';
import type { BlockItem } from '../../../core/targets';
import type { BlockKind, BlockPort, DataType, Project, SoftwareBlock } from '../../../core/model/types';
import type { BlockLine } from '../../../core/blocks/find';

/** What the screen Blocks says of blocks, ports and lines. No React, and no ID where there is a name. */

export const KIND: Record<BlockKind, string> = { parent: 'parent block', code: 'code block', chart: 'chart block', logic: 'logic block' };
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
  return `${block?.name ?? 'a block that is gone'}, ${element.name ?? `${element.kind} element`}`;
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

/** A stored first value: the ID of a value of an enumeration is said as Mode::Standby. */
export function valueWords(p: Project, type: DataType | undefined, value: string): string {
  const held = type && typeById(p, type.base);
  if (held?.kind !== 'enum') return value;
  const found = held.values?.find((v) => v.id === value);
  return found ? `${held.name}::${found.name}` : 'a value that is gone';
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
