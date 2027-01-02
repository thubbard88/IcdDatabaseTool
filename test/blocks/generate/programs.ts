import type { BlockPort, BlockType, CallSignature, DataType, Project, SoftwareBlock } from '../../../src/core/model/types';
import { sampleProject } from '../../../src/webview/model/sample';

/** Short ways to write made-up programs for the tests of the block headers. Every ID follows from its number. */

export const blockId = (n: number): string => `ICD-BLK-${200000 + n}`;
export const typeId = (n: number): string => `ICD-BTY-${200000 + n}`;

type PortSpec = Partial<BlockPort> & Pick<BlockPort, 'name' | 'direction'>;

export const of = (base: string, more: Partial<DataType> = {}): DataType => ({ base, ...more });
export const in_ = (name: string, type?: DataType, more: Partial<BlockPort> = {}): PortSpec => ({ name, direction: 'in', ...(type && { type }), ...more });
export const out = (name: string, type?: DataType, more: Partial<BlockPort> = {}): PortSpec => ({ name, direction: 'out', ...(type && { type }), ...more });

/** The ID of the port that a block has at this place, from 1. */
export const portId = (block: number, place: number): string => `${blockId(block)}-P${100000 + place}`;

export function block(n: number, name: string, kind: SoftwareBlock['kind'], ports: PortSpec[], more: Partial<SoftwareBlock> = {}): SoftwareBlock {
  return { id: blockId(n), name, kind, ...more, ports: ports.map((x, i) => ({ ...x, id: portId(n, i + 1), place: i + 1 })) };
}

/** A chart or logic block with the least inside that has no fault: one state, or a constant for each out port. */
export function drawn(b: SoftwareBlock): SoftwareBlock {
  if (b.kind === 'chart') return { ...b, chart: { start: `${b.id}-S100001`, states: [{ id: `${b.id}-S100001`, name: 'Idle' }], transitions: [] } };
  if (b.kind !== 'logic') return b;
  const made = b.ports.filter((x) => x.direction === 'out' && !x.call);
  const elementOf = (x: BlockPort) => `${b.id}-E${100001 + made.indexOf(x)}`;
  return {
    ...b,
    ports: b.ports.map((x) => (made.includes(x) ? { ...x, from: elementOf(x) } : x)),
    logic: { elements: made.map((x) => ({ id: elementOf(x), kind: 'constant', type: { ...x.type!, base: x.type!.base }, value: [x.type!.base === 'bool' ? 'true' : '1'] })) },
  };
}

export function signature(parameters: [string, DataType, 'in' | 'out'][], returns?: DataType): CallSignature {
  return { parameters: parameters.map(([name, type, direction], i) => ({ id: `${blockId(0)}-P100000-A${100000 + i}`, name, place: i + 1, type, direction })), ...(returns && { returns }) };
}

export function struct(n: number, name: string, members: [string, DataType, string?][], more: Partial<BlockType> = {}): BlockType {
  return { id: typeId(n), name, kind: 'struct', ...more, members: members.map(([member, type, initial], i) => ({ id: `${typeId(n)}-M${100000 + i}`, name: member, place: i + 1, type, ...(initial !== undefined && { initial }) })) };
}

export const valueId = (type: number, place: number): string => `${typeId(type)}-V${100000 + place}`;

export function enumeration(n: number, name: string, base: string, values: [string, string][], more: Partial<BlockType> = {}): BlockType {
  return { id: typeId(n), name, kind: 'enum', base, ...more, values: values.map(([value, number], i) => ({ id: valueId(n, i + 1), name: value, place: i + 1, number })) };
}

export const opaque = (n: number, name: string, cppName: string, more: Partial<BlockType> = {}): BlockType => ({ id: typeId(n), name, kind: 'opaque', cppName, ...more });

/** The sample with these blocks and types, each list by ID as a project holds them. */
export function program(blocks: SoftwareBlock[], blockTypes: BlockType[] = []): Project {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
  return { ...sampleProject(), blocks: [...blocks].sort(byId), blockTypes: [...blockTypes].sort(byId) };
}
