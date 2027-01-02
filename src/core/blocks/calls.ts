import type { BlockPort, Design, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { callRefusal } from './edit';
import { blockById, blockOfPort, blocksOf, portById, wayTo } from './find';
import { groupsOf, ratioOf, resolvedOrder } from './order';

type WithBlocks = Pick<Design, 'blocks'>;

/**
 * Who calls whom (section 6 of docs/design/software-blocks.md, "Call ports"). A call line is the `calls` of a port. It can
 * lead through call ports of parents. Only the two ends matter here: the block that calls and the block that provides.
 * After a Git merge a project can hold anything, so nothing here hangs or throws on that.
 */

export interface Call {
  /** The code block that calls, and its call port. It is no parent: a parent only hands a call on. */
  caller: SoftwareBlock;
  from: BlockPort;
  /** The code block that provides the call, and its call port. */
  provider: SoftwareBlock;
  to: BlockPort;
}

const ownerOf = (p: WithBlocks, port: BlockPort): SoftwareBlock | undefined => blockById(p, blockOfPort(port.id) ?? '');

/** Where the call line of a port leads. Undefined without a line, and for one that cannot be, which `block-line-place` says. */
function nextOf(p: WithBlocks, port: BlockPort): BlockPort | undefined {
  const to = port.calls === undefined ? undefined : portById(p, port.calls);
  const [a, b] = [ownerOf(p, port), to && ownerOf(p, to)];
  return to && a && b && !callRefusal(port, a, to, b) ? to : undefined;
}

interface Reached { calls: Call[]; ports: Set<string> }
const reached = once((p: WithBlocks): Reached => {
  const calls: Call[] = [];
  const ports = new Set<string>();
  /** By port ID: where its line ends, so that a long chain is walked once. */
  const ends = new Map<string, BlockPort | undefined>();
  const endOf = (from: BlockPort): BlockPort | undefined => {
    const way: string[] = [];
    const seen = new Set<string>();
    let port: BlockPort | undefined = from;
    while (port?.calls !== undefined && !ends.has(port.id) && !seen.has(port.id)) {
      seen.add(port.id);
      way.push(port.id);
      port = nextOf(p, port);
      if (port) ports.add(port.id);
    }
    const end = port && ends.has(port.id) ? ends.get(port.id) : port && seen.has(port.id) ? undefined : port;
    for (const id of way) ends.set(id, end);
    return end;
  };
  for (const b of blocksOf(p)) {
    // A drawn block cannot call, and a parent only hands on what comes from a block inside or, at a root, from outside.
    const root = b.kind === 'parent' && b.parent === undefined;
    if (b.kind !== 'code' && !root) continue;
    for (const from of b.ports) {
      if (!from.call || from.calls === undefined) continue;
      const to = endOf(from);
      const provider = to && ownerOf(p, to);
      if (!root && to?.direction === 'in' && provider?.kind === 'code') calls.push({ caller: b, from, provider, to });
    }
  }
  return { calls, ports };
});

/** Every call from a code block to a code block. A call that leaves the program, or ends nowhere, is not in it. */
export const callsOf = (p: WithBlocks): Call[] => reached(p).calls;

/** The ports that a call of a block, or one from outside, goes through or ends at. */
export const calledPorts = (p: WithBlocks): ReadonlySet<string> => reached(p).ports;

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

/**
 * How a call stands to the step of its provider. Call lines do not order the blocks (section 5), so the caller can run first.
 * `before`: in the steps in which both run, it does, and the call finds the provider as it was before that step. `apart`: both
 * never run in one step, so the order of the two changes nothing.
 */
export interface CallOrder {
  call: Call;
  /** The innermost block that holds both. Its order decides. */
  parent: string;
  /** The two blocks directly inside it that are, or hold, the caller and the provider. */
  from: SoftwareBlock;
  to: SoftwareBlock;
  /** The call port whose line joins these two. */
  line: BlockPort;
  when: 'before' | 'after' | 'apart';
}

const common = (a: number, b: number): number => { while (b) [a, b] = [b, a % b]; return a; };

/** At which steps of the block around the first of these the last one runs: `first`, then every `every`. Undefined where a rate or a start step is wrong, which `block-rate` says. */
function stepsOfInner(p: WithBlocks, way: readonly SoftwareBlock[]): { first: number; every: number } | undefined {
  let [first, every] = [0, 1];
  for (const b of way) {
    // Without a rate of its own it runs whenever the block around it does, also where no rate is known.
    const ratio = b.rateHz === undefined ? 1 : ratioOf(p, b.id);
    const start = b.startStep ?? 1;
    if (ratio === undefined || !Number.isInteger(start) || start < 1 || start > ratio) return undefined;
    first += (start - 1) * every;
    every *= ratio;
  }
  return Number.isSafeInteger(first) && Number.isSafeInteger(every) ? { first, every } : undefined;
}

/** Every call whose two ends are in one program, and whether the caller runs first. */
export const callOrders = once((p: WithBlocks): CallOrder[] => {
  const places = new Map<string, Map<string, number>>();
  const placeIn = (parent: string, id: string) => {
    let held = places.get(parent);
    if (!held) places.set(parent, (held = new Map(resolvedOrder(p, parent).order.map((x, i) => [x, i]))));
    return held.get(id);
  };
  return callsOf(p).flatMap((call): CallOrder[] => {
    const [a, b] = [wayTo(p, call.caller.id), wayTo(p, call.provider.id)];
    if (!a || !b) return [];
    const at = a.findIndex((x, i) => x !== b[i]);
    // A call line never leads from a block to itself, and not from one program to another.
    if (at < 1 || !b[at]) return [];
    const [parent, from, to] = [a[at - 1].id, a[at], b[at]];
    const [x, y] = [placeIn(parent, from.id), placeIn(parent, to.id)];
    const [runs, other] = [stepsOfInner(p, a.slice(at)), stepsOfInner(p, b.slice(at))];
    if (x === undefined || y === undefined || !runs || !other) return [];
    let line = call.from;
    const seen = new Set<string>();
    while (blockOfPort(line.id) !== from.id && !seen.has(line.id)) { seen.add(line.id); line = nextOf(p, line) ?? line; }
    const together = (runs.first - other.first) % common(runs.every, other.every) === 0;
    return [{ call, parent, from, to, line, when: !together ? 'apart' : x < y ? 'before' : 'after' }];
  });
});
