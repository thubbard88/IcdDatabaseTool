import type { Point } from './types';
import { BESIDE_PLACED, COLUMN_GAP, LANE, portOffset, ROW_GAP, STUB } from './sizes';

/**
 * Where the blocks stand. Data flows from left to right: a block stands one column to the right of the last of its
 * producers, and the rows of a column are ordered by the barycentre method, in three passes: from the left, from the
 * right, and from the left again. Equal things keep the order of the nodes and lines, which the caller sorts by id.
 * The ports of the parent are not ordered so: they keep the order of the nodes.
 */

export type Role = 'block' | 'in' | 'out';
/** A block, or the mark of a port of the parent block. */
export interface Node { role: Role; width: number; height: number; ins: number; outs: number; place?: Point }
/** A line between the nodes with these numbers, and the numbers of its ports. */
export interface Edge { from: number; out: number; to: number; in: number; delayed: boolean }

/**
 * The column of each node, from 0. Delayed lines do not count. A loop without a delay is broken at the line that closes
 * it, found by a walk in the order of the nodes, so the same diagram always gives the same columns.
 */
export function columnsOf(count: number, edges: Edge[]): number[] {
  const next: number[][] = Array.from({ length: count }, () => []);
  for (const e of edges) if (!e.delayed) next[e.from].push(e.to);
  const state = new Uint8Array(count);
  const done: number[] = [];
  const forward: number[][] = Array.from({ length: count }, () => []);
  for (let start = 0; start < count; start++) {
    if (state[start]) continue;
    const way: [node: number, at: number][] = [[start, 0]];
    state[start] = 1;
    while (way.length) {
      const top = way[way.length - 1];
      const [v, at] = top;
      if (at === next[v].length) { state[v] = 2; done.push(v); way.pop(); continue; }
      top[1] = at + 1;
      const w = next[v][at];
      if (state[w] === 1) continue; // This line closes a loop.
      forward[v].push(w);
      if (!state[w]) { state[w] = 1; way.push([w, 0]); }
    }
  }
  const column = new Array<number>(count).fill(0);
  for (let i = done.length - 1; i >= 0; i--) for (const w of forward[done[i]]) column[w] = Math.max(column[w], column[done[i]] + 1);
  return column;
}

/** The nodes of each column from the top. */
function rowsOf(nodes: Node[], edges: Edge[], column: number[], count: number): number[][] {
  const columns: number[][] = Array.from({ length: count }, () => []);
  nodes.forEach((_, i) => columns[column[i]].push(i));
  const row = new Array<number>(nodes.length);
  const number = (c: number[]) => c.forEach((v, i) => { row[v] = i; });
  columns.forEach(number);
  /** For each node, where its neighbours on one side stand: the row, and a part of a row for the port. */
  const beside = (side: 'left' | 'right') => {
    const of: [node: number, part: number][][] = nodes.map(() => []);
    for (const e of edges) {
      const [a, b] = [column[e.from], column[e.to]];
      if (a >= b) continue;
      if (side === 'left') of[e.to].push([e.from, (e.out + 1) / (nodes[e.from].outs + 1)]);
      else of[e.from].push([e.to, (e.in + 1) / (nodes[e.to].ins + 1)]);
    }
    return of;
  };
  const [left, right] = [beside('left'), beside('right')];
  for (const [of, order] of [[left, columns], [right, [...columns].reverse()], [left, columns]] as const) {
    for (const c of order) {
      if (c.length && nodes[c[0]].role !== 'block') continue;
      const at = new Map(c.map((v) => [v, of[v].length ? of[v].reduce((n, [u, part]) => n + row[u] + part, 0) / of[v].length : row[v] + 0.5]));
      c.sort((a, b) => at.get(a)! - at.get(b)! || row[a] - row[b]);
      number(c);
    }
  }
  return columns;
}

/** The room between each column and the next, wide enough for a lane for each out port whose lines turn there. */
function gapsOf(edges: Edge[], column: number[], count: number): number[] {
  const leaving = Array.from({ length: count }, () => new Set<string>());
  const arriving = Array.from({ length: count }, () => new Set<string>());
  for (const e of edges) {
    const net = `${e.from} ${e.out}`;
    leaving[column[e.from]].add(net);
    if (column[e.to] > 0) arriving[column[e.to] - 1].add(net);
  }
  return leaving.map((l, i) => Math.max(COLUMN_GAP, 2 * STUB + (l.size + arriving[i].size + 1) * LANE));
}

/** The place of each node. A node with a place of its own keeps it. The others never overlap a block. */
export function placesOf(nodes: Node[], edges: Edge[]): Point[] {
  // The ports of the parent do not count: they have columns of their own.
  const inner = columnsOf(nodes.length, edges.filter((e) => nodes[e.from].role === 'block' && nodes[e.to].role === 'block'));
  const last = Math.max(0, ...nodes.map((n, i) => (n.role === 'block' ? inner[i] : 0)));
  // The ports of the parent get a column of their own at each edge.
  const column = nodes.map((n, i) => (n.role === 'in' ? 0 : n.role === 'out' ? last + 2 : inner[i] + 1));
  const count = last + 3;
  const columns = rowsOf(nodes, edges, column, count);
  const gaps = gapsOf(edges, column, count);
  const places: (Point | undefined)[] = nodes.map((n) => n.place);
  const placed = nodes.flatMap((n, i) => (n.place ? [i] : []));
  const before: Edge[][] = nodes.map(() => []);
  const after: Edge[][] = nodes.map(() => []);
  for (const e of edges) { before[e.to].push(e); after[e.from].push(e); }

  const portY = (v: number, index: number, of: number) => places[v]!.y + portOffset(nodes[v].height, index, of);
  /** Down from the wanted place until nothing is in the way. */
  const free = (v: number, x: number, wanted: number) => {
    let y = wanted;
    for (let moved = true; moved;) {
      moved = false;
      for (const u of placed) {
        const [p, n] = [places[u]!, nodes[u]];
        const beside = n.place ? BESIDE_PLACED : 2 * STUB;
        if (x < p.x + n.width + beside && p.x < x + nodes[v].width + beside && y < p.y + n.height + ROW_GAP && p.y < y + nodes[v].height + ROW_GAP) { y = p.y + n.height + ROW_GAP; moved = true; }
      }
    }
    return y;
  };
  const put = (v: number, x: number, y: number) => { places[v] = { x, y }; placed.push(v); };

  let left = 0;
  for (let c = 1; c <= last + 1; c++) {
    let bottom = -Infinity;
    for (const v of columns[c]) {
      if (nodes[v].place) continue;
      const from = before[v].filter((e) => places[e.from] && nodes[e.from].role === 'block' && column[e.from] < c);
      // Level with its producers, so that their lines run straight.
      const wanted = from.length ? from.reduce((n, e) => n + portY(e.from, e.out, nodes[e.from].outs) - portOffset(nodes[v].height, e.in, nodes[v].ins), 0) / from.length : 0;
      // A producer that a person placed further right pushes its consumers on.
      const x = Math.max(left, ...from.filter((e) => !e.delayed).map((e) => places[e.from]!.x + nodes[e.from].width + gaps[column[e.from]]));
      const y = free(v, x, Math.max(wanted, bottom + ROW_GAP));
      put(v, x, y);
      bottom = y + nodes[v].height;
    }
    left += Math.max(0, ...columns[c].filter((v) => !nodes[v].place).map((v) => nodes[v].width)) + gaps[c];
  }

  const blocks = nodes.flatMap((n, i) => (n.role === 'block' ? [i] : []));
  const lowest = blocks.length ? Math.min(...blocks.map((v) => places[v]!.x)) : 0;
  const highest = blocks.length ? Math.max(...blocks.map((v) => places[v]!.x + nodes[v].width)) : 0;
  for (const c of [0, count - 1]) {
    let bottom = -Infinity;
    for (const v of columns[c]) {
      const x = c === 0 ? lowest - gaps[0] - nodes[v].width : highest + gaps[last + 1];
      const lines = (c === 0 ? after[v] : before[v]).filter((e) => places[c === 0 ? e.to : e.from]);
      const other = (e: Edge) => (c === 0 ? portY(e.to, e.in, nodes[e.to].ins) : portY(e.from, e.out, nodes[e.from].outs));
      const wanted = lines.length ? lines.reduce((n, e) => n + other(e), 0) / lines.length - nodes[v].height / 2 : 0;
      const y = free(v, x, Math.max(wanted, bottom + LANE));
      put(v, x, y);
      bottom = y + nodes[v].height;
    }
  }
  return places as Point[];
}
