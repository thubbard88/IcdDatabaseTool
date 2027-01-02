import type { BlockPort, Project, SoftwareBlock } from '../../model/types';
import { once } from '../../once';
import { blockById, blockOfPort, portById } from '../find';

/**
 * Where a value comes from, as the calling code sees it (section 6 of docs/design/software-blocks.md). Handing on is not
 * work: what a code block passes on, and what a parent only hands through, is read where it is made.
 */

export type Source =
  /** An in port of the parent itself. */
  | { from: 'in'; port: BlockPort }
  /** An out port of a block inside that makes a value, or keeps one. The parent has a variable for it. */
  | { from: 'signal'; port: BlockPort }
  /** An optional in port without a line, behind a block that hands it on. Its first value stands for it. */
  | { from: 'constant'; port: BlockPort };

/** `delays`: how many `delayed` in ports of blocks inside the parent lie on the way. */
export interface Found { source: Source; delays: number }

/** Undefined where nothing comes, or the way goes round in a circle. `fromId` is what a line in `scope` comes from. */
export function sourceOf(p: Project, scope: SoftwareBlock, fromId: string | undefined): Found | undefined {
  let delays = 0;
  const seen = new Set<string>();
  for (let at = fromId; at !== undefined && !seen.has(at);) {
    seen.add(at);
    const port = portById(p, at);
    const block = blockById(p, blockOfPort(at) ?? '');
    if (!port || !block) return undefined;
    if (block.id === scope.id) return port.direction === 'in' ? { source: { from: 'in', port }, delays } : undefined;
    if (block.parent !== scope.id || port.direction !== 'out') return undefined;
    let taken: BlockPort | undefined;
    if (block.kind === 'code' && port.passesOn !== undefined) {
      taken = block.ports.find((x) => x.id === port.passesOn && x.direction === 'in');
      if (!taken) return undefined;
    } else if (block.kind === 'parent') taken = handsOn(p, block, port);
    if (!taken) return { source: { from: 'signal', port }, delays };
    if (taken.delayed) delays++;
    if (taken.from === undefined) return { source: { from: 'constant', port: taken }, delays };
    at = taken.from;
  }
  return undefined;
}

/** By out port. Null: it makes a value, or it is being looked at, so that a block inside itself does not go on for ever. */
const known = once((_: Project) => new Map<string, BlockPort | null>());

/**
 * The in port of a parent that one of its out ports only hands on, without a delay on the way. Such an out port has no
 * variable and no member in the header of an inner parent: whoever reads it reads what comes into the in port.
 */
export function handsOn(p: Project, block: SoftwareBlock, out: BlockPort): BlockPort | undefined {
  const all = known(p);
  let found = all.get(out.id);
  if (found === undefined) {
    all.set(out.id, null);
    const behind = sourceOf(p, block, out.from);
    found = behind?.source.from === 'in' && !behind.delays ? behind.source.port : null;
    all.set(out.id, found);
  }
  return found ?? undefined;
}

/**
 * The port whose value a port gives, through all parents and all blocks that hand on: its type, its name and its first value
 * are those of the signal. An optional in port without a line ends the way too.
 */
export function producerOf(p: Project, portId: string): BlockPort | undefined {
  const seen = new Set<string>();
  for (let at: string | undefined = portId; at !== undefined && !seen.has(at);) {
    seen.add(at);
    const port = portById(p, at);
    const block = blockById(p, blockOfPort(at) ?? '');
    if (!port || !block) return undefined;
    if (port.direction === 'in') {
      if (block.parent === undefined || port.from === undefined) return port;
      at = port.from;
    } else if (block.kind === 'parent') at = port.from;
    else if (block.kind === 'code' && port.passesOn !== undefined) at = port.passesOn;
    else return port;
  }
  return undefined;
}

/**
 * Which value of its signal a port gives, as a text: the port that makes it, and the parent of each delay on the way. Two ports
 * with one text always have the same value. The number of delays is not enough: two parents that each keep the value of their
 * last step do not step at the same moment.
 */
export function valueAt(p: Project, portId: string): string {
  const producer = producerOf(p, portId);
  const delays: string[] = [];
  const seen = new Set<string>();
  for (let at: string | undefined = portId; at !== undefined && at !== producer?.id && !seen.has(at);) {
    seen.add(at);
    const port = portById(p, at);
    const block = blockById(p, blockOfPort(at) ?? '');
    if (port?.direction === 'in' && port.delayed) delays.push(block?.parent ?? '');
    at = port?.direction === 'out' && block?.kind === 'code' ? port.passesOn : port?.from;
  }
  return [producer?.id ?? portId, ...delays].join(' ');
}
