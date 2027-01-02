import type { BlockPort, Design, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { blockById, blockOfPort, blocksOf, portById } from './find';
import { groupsOf } from './order';

type WithBlocks = Pick<Design, 'blocks'>;

/**
 * Who calls whom (section 6 of docs/design/software-blocks.md, "Call ports"). A call line is the `calls` of a port. It can
 * lead through call ports of parents. Only the two ends matter here: the block that calls and the block that provides.
 * After a Git merge a project can hold anything, so nothing here hangs or throws on that.
 */

export interface Call {
  /** The block that calls, and its call port. It is no parent: a parent only hands a call on. */
  caller: SoftwareBlock;
  from: BlockPort;
  /** The code block that provides the call, and its call port. */
  provider: SoftwareBlock;
  to: BlockPort;
}

/** Every call from a block that does work to a code block. A call that leaves the program, or ends nowhere, is not in it. */
export const callsOf = once((p: WithBlocks): Call[] => {
  const ownerOf = (port: BlockPort) => blockById(p, blockOfPort(port.id) ?? '');
  /** By port ID: where its line ends, so that a long chain is walked once. */
  const ends = new Map<string, BlockPort | undefined>();
  const endOf = (from: BlockPort): BlockPort | undefined => {
    const way: string[] = [];
    let port: BlockPort | undefined = from;
    const seen = new Set<string>();
    while (port?.calls !== undefined && !ends.has(port.id) && !seen.has(port.id)) {
      seen.add(port.id);
      way.push(port.id);
      port = portById(p, port.calls);
    }
    const end = port && ends.has(port.id) ? ends.get(port.id) : port && seen.has(port.id) ? undefined : port;
    for (const id of way) ends.set(id, end);
    return end;
  };
  const out: Call[] = [];
  for (const caller of blocksOf(p)) {
    if (caller.kind === 'parent') continue;
    for (const from of caller.ports) {
      if (!from.call || from.calls === undefined) continue;
      const to = endOf(from);
      const provider = to && ownerOf(to);
      if (to?.call && to.direction === 'in' && provider?.kind === 'code') out.push({ caller, from, provider, to });
    }
  }
  return out;
});

/**
 * One circle of calls for each group of blocks that call each other, as the calls that lead round it, from the lowest ID
 * and back to it. One for each group and not one for each circle, as there can be very many.
 */
export function callCircles(p: WithBlocks): Call[][] {
  const calls = callsOf(p);
  const ids = [...new Set(calls.flatMap((c) => [c.caller.id, c.provider.id]))].sort();
  const at = new Map(ids.map((id, i) => [id, i]));
  const made: Call[][] = ids.map(() => []);
  for (const c of calls) made[at.get(c.caller.id)!].push(c);
  for (const list of made) list.sort((a, b) => (a.provider.id + a.to.id < b.provider.id + b.to.id ? -1 : 1));
  const next = made.map((list) => list.map((c) => at.get(c.provider.id)!));
  const { of, groups } = groupsOf(next);
  const out: Call[][] = [];
  for (const group of groups) {
    const start = Math.min(...group);
    if (group.length === 1 && !next[start].includes(start)) continue;
    // The shortest way from the first block back to it, inside the group.
    const by = new Map<number, Call>();
    const queue = [start];
    for (let i = 0; i < queue.length && !by.has(start); i++) {
      for (const c of made[queue[i]]) {
        const to = at.get(c.provider.id)!;
        if (of[to] !== of[start] || by.has(to)) continue;
        by.set(to, c);
        queue.push(to);
      }
    }
    const way: Call[] = [];
    let b = start;
    do { const c = by.get(b)!; way.push(c); b = at.get(c.caller.id)!; } while (b !== start);
    out.push(way.reverse());
  }
  return out.sort((a, b) => (a[0].caller.id < b[0].caller.id ? -1 : 1));
}
