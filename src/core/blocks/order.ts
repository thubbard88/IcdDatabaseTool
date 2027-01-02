import type { Design, SoftwareBlock } from '../model/types';
import { once } from '../once';
import { blockById, blockOfPort, blocksOf, childrenOf, linesOf, portById } from './find';

/**
 * In which order the blocks run, what leads round in a circle, and where two rates meet. Section 5 of
 * docs/design/software-blocks.md says each step. Flight code runs in this order, so ties go by permanent ID and never by a
 * place in a list.
 *
 * After a Git merge a project can hold anything. Nothing here hangs or throws on that, and nothing calls itself, so that a
 * long chain of blocks does not fill the stack.
 */

type WithBlocks = Pick<Design, 'blocks'>;

/** Relative, for a ratio of two rates that are typed as decimal numbers. */
const SLACK = 1e-9;
export const ratesDiffer = (a: number, b: number): boolean => Math.abs(a - b) > SLACK * Math.max(a, b);

/** Of the numbers 0 to n - 1, the lowest comes out first. */
export class Lowest {
  private heap: number[] = [];
  get size(): number { return this.heap.length; }
  push(x: number): void {
    const h = this.heap;
    let at = h.push(x) - 1;
    for (let up = (at - 1) >> 1; at > 0 && h[up] > x; at = up, up = (at - 1) >> 1) h[at] = h[up];
    h[at] = x;
  }
  pop(): number {
    const h = this.heap;
    const [first, last] = [h[0], h.pop()!];
    let at = 0;
    for (let down = 1; down < h.length; at = down, down = 2 * at + 1) {
      if (down + 1 < h.length && h[down + 1] < h[down]) down++;
      if (h[down] >= last) break;
      h[at] = h[down];
    }
    if (h.length) h[at] = last;
    return first;
  }
}

/** The blocks inside one parent, and the lines that make one run before another. A block is a number: its place by ID. */
interface Graph {
  blocks: SoftwareBlock[];
  /** From the producer to the receiver, by the ID of the line. A block that is itself a parent is one block. */
  lines: { id: string; from: number; to: number }[];
  next: number[][];
}

function graphOf(p: WithBlocks, parentId: string): Graph {
  // Of two with one ID, which only damaged data has, the first counts.
  const blocks = childrenOf(p, parentId).filter((b, i, all) => b.id !== all[i - 1]?.id);
  const at = new Map(blocks.map((b, i) => [b.id, i]));
  const lines: Graph['lines'] = [];
  const next: number[][] = blocks.map(() => []);
  for (const line of linesOf(p, parentId)) {
    // A call gives no value to wait for, and a port of the parent is not a block of this order.
    if (line.call) continue;
    const [out, into] = [portById(p, line.from), portById(p, line.to)];
    if (out?.direction !== 'out' || into?.direction !== 'in' || into.delayed) continue;
    const [from, to] = [at.get(blockOfPort(line.from)!), at.get(blockOfPort(line.to)!)];
    if (from === undefined || to === undefined) continue;
    lines.push({ id: line.id, from, to });
    next[from].push(to);
  }
  return { blocks, lines, next };
}

/**
 * The groups of blocks that lead round in a circle (strongly connected, after Tarjan, without recursion). `of` is the number
 * of the group of each block: two blocks are on one circle exactly when they have the same.
 */
export function groupsOf(next: number[][]): { of: number[]; groups: number[][] } {
  const of = next.map(() => -1);
  const found = next.map(() => -1);
  const low = next.map(() => 0);
  const open: number[] = [];
  const groups: number[][] = [];
  let count = 0;
  for (let start = 0; start < next.length; start++) {
    if (found[start] >= 0) continue;
    const way: { block: number; tried: number }[] = [{ block: start, tried: 0 }];
    found[start] = low[start] = count++;
    open.push(start);
    while (way.length) {
      const here = way[way.length - 1];
      const b = here.block;
      if (here.tried < next[b].length) {
        const to = next[b][here.tried++];
        if (found[to] < 0) {
          found[to] = low[to] = count++;
          open.push(to);
          way.push({ block: to, tried: 0 });
        } else if (of[to] < 0) low[b] = Math.min(low[b], found[to]);
        continue;
      }
      way.pop();
      if (way.length) { const back = way[way.length - 1].block; low[back] = Math.min(low[back], low[b]); }
      if (low[b] !== found[b]) continue;
      const group: number[] = [];
      let member: number;
      do { member = open.pop()!; of[member] = groups.length; group.push(member); } while (member !== b);
      groups.push(group);
    }
  }
  return { of, groups };
}

/** Steps 2 and 3 of section 5: the blocks in the order in which they run. `of` is the loop of each block, as `groupsOf` gives it. */
function placed({ blocks, next }: Graph, of: number[]): number[] {
  const set = blocks.map((b) => (Number.isFinite(b.order) ? b.order! : undefined));
  /** How many lines of each block come from one that is not placed yet. */
  const waits = blocks.map(() => 0);
  /** Of these, the lines that come from outside its own loop. */
  const waitsOutside = blocks.map(() => 0);
  next.forEach((list, from) => { for (const to of list) { waits[to]++; if (of[from] !== of[to]) waitsOutside[to]++; } });
  // The blocks with a set order, the lowest order first and of equal ones the lowest ID. Only those with the lowest order that is left may run.
  const ordered = blocks.map((_, i) => i).filter((i) => set[i] !== undefined).sort((a, b) => set[a]! - set[b]! || a - b);
  const done = blocks.map(() => false);
  const [readySet, readyFree] = [new Lowest(), new Lowest()];
  /** Without a set order, and waiting at most for its own loop. Some are placed already. */
  const inLoop = new Lowest();
  /** The first of `ordered` that is not placed, and the end of those with its order. */
  let [first, end] = [0, 0];
  let current: number | undefined;
  const order: number[] = [];
  blocks.forEach((_, i) => { if (set[i] === undefined) { if (!waits[i]) readyFree.push(i); if (!waitsOutside[i]) inLoop.push(i); } });
  while (order.length < blocks.length) {
    while (first < ordered.length && done[ordered[first]]) first++;
    if (first < ordered.length && first >= end) {
      current = set[ordered[first]];
      for (end = first; end < ordered.length && set[ordered[end]] === current; end++) if (!waits[ordered[end]]) readySet.push(ordered[end]);
    }
    let b: number;
    if (readySet.size) b = readySet.pop();
    else if (readyFree.size) b = readyFree.pop();
    // Nothing is ready: the set orders say otherwise than the lines, or there is a loop.
    else if (first < ordered.length) b = ordered[first];
    // Only loops are left, and what waits for them. There is always a loop that waits for no other.
    else do b = inLoop.pop(); while (done[b]);
    done[b] = true;
    order.push(b);
    for (const to of next[b]) {
      if (of[b] !== of[to] && !--waitsOutside[to] && set[to] === undefined) inLoop.push(to);
      if (--waits[to] || done[to]) continue;
      if (set[to] === undefined) readyFree.push(to);
      else if (set[to] === current) readySet.push(to);
    }
  }
  return order;
}

interface Analysis { order: string[]; against: string[]; loops: string[][]; /** For each block, those that wait for it. */ next: Map<string, string[]> }

function analyse(p: WithBlocks, parentId: string): Analysis {
  const graph = graphOf(p, parentId);
  const { blocks, lines, next } = graph;
  const { of, groups } = groupsOf(next);
  const order = placed(graph, of);
  const place = blocks.map(() => 0);
  order.forEach((b, i) => { place[b] = i; });
  return {
    order: order.map((b) => blocks[b].id),
    against: lines.filter((l) => place[l.to] < place[l.from] && of[l.from] !== of[l.to]).map((l) => l.id),
    loops: groups.filter((g) => g.length > 1 || next[g[0]].includes(g[0]))
      .map((g) => g.sort((a, b) => a - b))
      .sort((a, b) => a[0] - b[0])
      .map((g) => g.map((b) => blocks[b].id)),
    next: new Map(next.map((to, i) => [blocks[i].id, to.map((b) => blocks[b].id)])),
  };
}

const kept = once((_blocks: SoftwareBlock[]) => new Map<string, Analysis>());
function analysisOf(p: WithBlocks, parentId: string): Analysis {
  const all = kept(blocksOf(p));
  let found = all.get(parentId);
  if (!found) all.set(parentId, (found = analyse(p, parentId)));
  return found;
}

/**
 * The order in which a parent runs the blocks inside, which is never stored. A producer runs before its receiver, unless the
 * in port is `delayed`. A set order is always kept among the blocks that have one. `against` has the IDs of the lines whose
 * receiver runs before the producer, without those that are part of a loop. Only a set order can cause one.
 */
export function resolvedOrder(p: WithBlocks, parentId: string): { order: string[]; against: string[] } {
  const { order, against } = analysisOf(p, parentId);
  return { order, against };
}

/**
 * The blocks inside a parent that lead round in a circle without a delay. One list for each group, not one for each circle,
 * as there can be very many. A block that feeds itself is a group of its own. Sorted by ID, the lists by their first.
 */
export const loops = (p: WithBlocks, parentId: string): string[][] => analysisOf(p, parentId).loops;

/** Whether lines without a delay lead from one block inside a parent to another, also by way of others. Then no order lets the other run first. */
export function waitsFor(p: WithBlocks, parentId: string, receiver: string, producer: string): boolean {
  const { next } = analysisOf(p, parentId);
  const seen = new Set([producer]);
  for (const at of seen) for (const to of next.get(at) ?? []) { if (to === receiver) return true; seen.add(to); }
  return false;
}

const rates = once((_blocks: SoftwareBlock[]) => new Map<string, number | undefined>());
/** The rate at which a block runs: its own, or that of the block around it. Undefined where none is said, or what is said is no rate. */
export function rateOf(p: WithBlocks, blockId: string): number | undefined {
  const known = rates(blocksOf(p));
  const way: string[] = [];
  const seen = new Set<string>();
  let rate: number | undefined;
  for (let at: string | undefined = blockId; at !== undefined && !seen.has(at);) {
    if (known.has(at)) { rate = known.get(at); break; }
    const block = blockById(p, at);
    if (!block) break;
    seen.add(at);
    way.push(at);
    if (block.rateHz !== undefined) {
      rate = Number.isFinite(block.rateHz) && block.rateHz > 0 ? block.rateHz : undefined;
      break;
    }
    at = block.parent;
  }
  for (const id of way) known.set(id, rate);
  return rate;
}

/** The time between two steps of a block, in seconds: the dt of charts and logic. Undefined without a rate. */
export function stepTimeOf(p: WithBlocks, blockId: string): number | undefined {
  const rate = rateOf(p, blockId);
  return rate === undefined ? undefined : 1 / rate;
}

/** How many steps of its parent one step of a block takes. Undefined when that is no whole number from 1, or a rate is missing. */
export function ratioOf(p: WithBlocks, blockId: string): number | undefined {
  const parent = blockById(p, blockId)?.parent;
  if (parent === undefined) return undefined;
  const [outer, own] = [rateOf(p, parent), rateOf(p, blockId)];
  if (outer === undefined || own === undefined) return undefined;
  const whole = Math.round(outer / own);
  return whole >= 1 && Math.abs(outer / own - whole) <= SLACK * whole ? whole : undefined;
}

/**
 * The IDs of the lines drawn inside a parent whose two ends have different rates, and that are not marked as a rate change.
 * An end at a port of the parent has the rate of the parent, and one at a block inside the rate of that block, also when it
 * is a parent itself. Where a rate is missing, nothing can be said here.
 */
export function rateCrossings(p: WithBlocks, parentId: string): string[] {
  return linesOf(p, parentId).filter((line) => {
    const into = portById(p, line.to);
    // The lines inside a logic block end at an element, which has no port and no rate of its own.
    if (line.call || !portById(p, line.from) || !into || into.rateChange) return false;
    const [from, to] = [rateOf(p, blockOfPort(line.from)!), rateOf(p, blockOfPort(line.to)!)];
    return from !== undefined && to !== undefined && ratesDiffer(from, to);
  }).map((line) => line.id);
}

/** All blocks inside a root in the order in which they run, each before those inside it, with the number shown in its corner: 1, 1.1, 1.2, 2. */
export function fullOrder(p: WithBlocks, rootId: string): { block: string; number: string }[] {
  const out: { block: string; number: string }[] = [];
  if (!blockById(p, rootId)) return out;
  const seen = new Set<string>();
  /** What is still to be written, the next one last. The root has no number. */
  const left = [{ block: rootId, number: '' }];
  while (left.length) {
    const here = left.pop()!;
    if (seen.has(here.block)) continue;
    seen.add(here.block);
    if (here.block !== rootId) out.push(here);
    const inside = resolvedOrder(p, here.block).order;
    for (let i = inside.length - 1; i >= 0; i--) left.push({ block: inside[i], number: here.number ? `${here.number}.${i + 1}` : `${i + 1}` });
  }
  return out;
}
