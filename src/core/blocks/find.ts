import type { BlockPort, Design, SoftwareBlock } from '../model/types';
import { once } from '../once';

/**
 * Finds blocks, ports and lines of the software (section 8 of docs/design/software-blocks.md). All else in the program asks
 * here and not in the lists, as a line is stored as a field of the port that it feeds.
 *
 * After a Git merge a block can be inside itself, or inside one that is gone. Nothing here hangs or throws on that.
 */

type WithBlocks = Pick<Design, 'blocks'>;

const NONE: SoftwareBlock[] = [];
/** By character code, as every list is sorted. */
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface Index {
  blocks: Map<string, SoftwareBlock>;
  ports: Map<string, BlockPort>;
  /** By the ID of the parent. Roots are under undefined. */
  children: Map<string | undefined, SoftwareBlock[]>;
}
const indexOf = once((blocks: SoftwareBlock[]): Index => {
  const index: Index = { blocks: new Map(), ports: new Map(), children: new Map() };
  for (const b of blocks) {
    // Of two with one ID, which only damaged data has, the first counts.
    if (!index.blocks.has(b.id)) index.blocks.set(b.id, b);
    for (const x of b.ports) if (!index.ports.has(x.id)) index.ports.set(x.id, x);
    const held = index.children.get(b.parent);
    if (held) held.push(b); else index.children.set(b.parent, [b]);
  }
  for (const held of index.children.values()) held.sort(byId);
  return index;
});

export const blocksOf = (p: WithBlocks): SoftwareBlock[] => p.blocks ?? NONE;

export const blockById = (p: WithBlocks, id: string): SoftwareBlock | undefined => indexOf(blocksOf(p)).blocks.get(id);

/** The blocks directly inside a block, by ID. Without an ID: the root blocks. */
export const childrenOf = (p: WithBlocks, id?: string): SoftwareBlock[] => indexOf(blocksOf(p)).children.get(id) ?? NONE;

/** The ID of the block that a port is of. Undefined for what is not the ID of a port. */
export const blockOfPort = (portId: string): string | undefined => /^(ICD-BLK-\d+)-P\d+$/.exec(portId)?.[1];

export const portById = (p: WithBlocks, id: string): BlockPort | undefined => indexOf(blocksOf(p)).ports.get(id);

/** In the order on screen and in code: by place, and of two with one place the lower ID first. In ports and out ports are in one list. */
export const portsInOrder = (block: Pick<SoftwareBlock, 'ports'>): BlockPort[] => [...block.ports].sort((a, b) => a.place - b.place || byId(a, b));

/** The block and those around it, from the outermost inwards. Undefined where that leads round in a circle, or to a block that is gone. */
export function wayTo(p: WithBlocks, id: string): SoftwareBlock[] | undefined {
  const { blocks } = indexOf(blocksOf(p));
  const way: SoftwareBlock[] = [];
  const seen = new Set<string>();
  for (let at: string | undefined = id; at !== undefined;) {
    const block = blocks.get(at);
    if (!block || seen.has(at)) return undefined;
    seen.add(at);
    way.push(block);
    at = block.parent;
  }
  return way.reverse();
}

/** The root block that a block is in, which is itself for a root. Undefined where there is none: its parent is gone, or it is inside itself. */
export const rootOf = (p: WithBlocks, id: string): SoftwareBlock | undefined => wayTo(p, id)?.[0];

/** The names from the root block to this one, itself included: ['exec', 'nav_filter']. Empty where it has no root. */
export const blockPath = (p: WithBlocks, id: string): string[] => wayTo(p, id)?.map((b) => b.name) ?? [];

export interface BlockLine {
  /** Of the port that it feeds. Of a call, the port that calls. For an element of a logic block "<element ID>.<port number>". */
  id: string;
  /** The port or the element that it comes from. Of a call, the port that calls. It may be gone. */
  from: string;
  /** The port or the element that it goes to. Of a call, the next port on the way to the provider. */
  to: string;
  call: boolean;
}

/** All lines that are drawn inside a block, by ID: between the blocks in it, and to and from its own ports. Of a logic block those between its elements. */
export function linesOf(p: WithBlocks, parentId: string): BlockLine[] {
  const parent = blockById(p, parentId);
  if (!parent) return [];
  const out: BlockLine[] = [];
  const take = (port: BlockPort) => {
    // A call port has no value, so what feeds it would be a mistake in the data.
    if (port.call || port.calls !== undefined) { if (port.calls !== undefined) out.push({ id: port.id, from: port.id, to: port.calls, call: true }); } else if (port.from !== undefined) out.push({ id: port.id, from: port.from, to: port.id, call: false });
  };
  // What a port of a block inside receives, and whom it calls, is a matter of the parent.
  const outside = (port: BlockPort) => (port.direction === 'in') !== (port.call !== undefined || port.calls !== undefined);
  for (const b of childrenOf(p, parentId)) b.ports.filter(outside).forEach(take);
  // What an out port of its own gives, and who does a call that comes in, lies inside.
  parent.ports.filter((x) => !outside(x)).forEach(take);
  for (const e of parent.logic?.elements ?? []) for (const [port, from] of Object.entries(e.from ?? {})) out.push({ id: `${e.id}.${port}`, from, to: e.id, call: false });
  return out.sort(byId);
}
