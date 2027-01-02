import { readersOf, uidOf } from './blocks/binding';
import { blockById, blockOfPort, blockPath, blocksOf, portById } from './blocks/find';
import { nameOf } from './blocks/names';
import { rateOf } from './blocks/order';
import { plain } from './delayModel';
import type { Choice } from './endToEndPath';
import type { BlockPort, Project, SoftwareBlock } from './model/types';

/**
 * The step of End to end inside the software, at each end of a path (#452): the block that makes the value at the sender,
 * and the blocks that read it at the receiver. Where an LRU has no software blocks there is no step, and the page is as it was.
 */
export interface SoftwareEnd {
  /** The bound ports of root blocks, "exec.pitch". Empty: the LRU has blocks, and none has a port for this signal. */
  ports: string[];
  /** The port or the root block to open. */
  at: string;
  /** The block that makes the value, or those that read it, each with its rate. */
  blocks: { path: string; rateHz?: number }[];
  /**
   * At the receiver, the longest time from the value being at the port until every block that reads it has it.
   * `unassessed` where a rate on the way is not known. Absent where no block reads it, and at the sender, where this time
   * is part of the specified delay of the signal.
   */
  delayMs?: number | 'unassessed';
  /** At the sender: which block makes it, or how often it runs, is not known. */
  unassessed?: true;
}

export function softwareEnd(p: Project, lru: string, role: 'sender' | 'receiver', signalId: string, messageId: string): SoftwareEnd | undefined {
  const device = p.devices.find((d) => d.id === lru);
  if (!device) return undefined;
  const uid = uidOf(device);
  const roots = blocksOf(p).filter((b) => b.parent === undefined && b.lrus?.includes(uid));
  if (!roots.length) return undefined;
  const direction = role === 'sender' ? 'out' : 'in';
  const bound: { block: SoftwareBlock; port: BlockPort }[] = roots.flatMap((block) => block.ports
    .filter((port) => port.direction === direction && port.icd?.some((x) => x.signal === signalId && (x.lru ?? uid) === uid && (x.message ?? messageId) === messageId))
    .map((port) => ({ block, port })));
  const ports = bound.map(({ block, port }) => `${block.name}.${port.name}`);
  const blocks = new Map<string, { path: string; rateHz?: number }>();
  const add = (id: string) => {
    const rate = rateOf(p, id);
    blocks.set(id, { path: blockPath(p, id).join('.') || (blockById(p, id)?.name ?? id), ...(rate === undefined ? {} : { rateHz: rate }) });
  };
  const at = bound[0]?.port.id ?? roots[0].id;
  if (role === 'sender') {
    for (const { block, port } of bound) {
      // A root that holds no others makes its value itself. Otherwise the line into the port says who does.
      const producer = block.kind !== 'parent' ? port.id : nameOf(p, port.id)?.producer;
      const owner = producer === undefined || !portById(p, producer) ? undefined : blockOfPort(producer);
      if (owner !== undefined) add(owner);
    }
    const all = [...blocks.values()];
    return { ports, at, blocks: all, ...(ports.length && (!all.length || all.some((x) => x.rateHz === undefined)) ? { unassessed: true as const } : {}) };
  }
  const readers = bound.flatMap(({ port }) => readersOf(p, port.id));
  for (const r of readers) add(r.block);
  const delayMs = !readers.length ? undefined : readers.some((r) => r.delaySec === undefined) ? 'unassessed' as const : Math.max(...readers.map((r) => r.delaySec!)) * 1000;
  return { ports, at, blocks: [...blocks.values()].sort((a, b) => a.path.localeCompare(b.path)), ...(delayMs === undefined ? {} : { delayMs }) };
}

/**
 * What the delay and the verdict of a path do not hold: the time in the software of the receiver, which the steps of its
 * blocks take. Undefined where it has no software blocks. The time at the sender is part of its specified delay.
 */
export function softwareNote(p: Project, c: Pick<Choice, 'receiver' | 'signal' | 'message' | 'route'>): string | undefined {
  const end = c.receiver === undefined ? undefined : softwareEnd(p, c.receiver, 'receiver', c.signal.id, c.message.id);
  if (!end) return undefined;
  const ms = end.delayMs;
  if (typeof ms !== 'number') return `the time in the software of ${c.receiver}. It is unassessed.`;
  const left = c.route?.result?.knownMarginMs;
  return `up to ${plain(ms)} ms in the software of ${c.receiver}, until each block that reads the value has it.${left !== undefined && left >= 0 && ms > left ? ' That is more than what is left to the limit.' : ''}`;
}
