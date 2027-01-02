import { placesOf, type Edge, type Node } from './layout';
import { routes, type Rect, type Wire } from './route';
import { CLEAR, FARTHEST, PORT_HEIGHT, PORT_WIDTH, portOffset, STUB } from './sizes';
import { dotsOf, sharedStart } from './trunk';
import type { ArrangeBlock, Arrangement, Diagram, LeftOut, Point, PortRef } from './types';

export type { ArrangeBlock, ArrangeLine, Arrangement, Diagram, LeftOut, Point, PortRef, RoutedLine, Trunk } from './types';

/**
 * Places for the blocks of one diagram, and a route for each line (issue 442).
 *
 * The same diagram always gives the same picture, also when its lists are in another order, as after a merge: wherever
 * two things are equal, their ids decide. Only the order of the ports counts, of a block and of the parent, as it is
 * given. The answer has blocks, ports and lines in the order of the given lists, and names in `leftOut` what it could
 * not show.
 *
 * `previous`, for dragging: the answer for the diagram before blocks were moved. A line whose ends are where they were,
 * and that no block with another place or size comes near, keeps its route; only the others are routed. This is much
 * faster, but the picture can differ from the one without `previous`. So ask once without it when the drag ends.
 */
export function arrange(given: Diagram, previous?: Arrangement): Arrangement {
  const { d, leftOut } = usable(sortedById(given));
  for (const b of d.blocks) {
    // A number that is not finite gives a picture without meaning, and a very large one never comes to an end.
    const numbers = [b.width, b.height, b.place?.x ?? 0, b.place?.y ?? 0];
    if (!numbers.every((n) => Math.abs(n) <= FARTHEST)) throw new Error(`Block ${b.id} has a place or a size that cannot be drawn.`);
  }
  // The blocks, then a mark for each port of the parent.
  const nodes: Node[] = [
    ...d.blocks.map((b): Node => ({ role: 'block', width: b.width, height: b.height, ins: b.inPorts.length, outs: b.outPorts.length, ...(b.place ? { place: b.place } : {}) })),
    ...d.inPorts.map((): Node => ({ role: 'in', width: PORT_WIDTH, height: PORT_HEIGHT, ins: 0, outs: 1 })),
    ...d.outPorts.map((): Node => ({ role: 'out', width: PORT_WIDTH, height: PORT_HEIGHT, ins: 1, outs: 0 })),
  ];
  const blockAt = new Map(d.blocks.map((b, i) => [b.id, i]));
  const node = (ref: PortRef, side: 'from' | 'to'): [node: number, port: number] => {
    if (ref.block === undefined) {
      const i = (side === 'from' ? d.inPorts : d.outPorts).indexOf(ref.port);
      return [d.blocks.length + (side === 'from' ? 0 : d.inPorts.length) + i, 0];
    }
    const v = blockAt.get(ref.block)!;
    return [v, d.blocks[v][side === 'from' ? 'outPorts' : 'inPorts'].indexOf(ref.port)];
  };
  const edges: Edge[] = d.lines.map((l) => {
    const [from, out] = node(l.from, 'from');
    const [to, into] = node(l.to, 'to');
    return { from, out, to, in: into, delayed: l.delayed };
  });
  const places = placesOf(nodes, edges);

  const rects = nodes.map((n, i) => ({ ...places[i], width: n.width, height: n.height }));
  const outAt = (v: number, port: number): Point => ({ x: places[v].x + nodes[v].width, y: places[v].y + portOffset(nodes[v].height, port, nodes[v].outs) });
  const inAt = (v: number, port: number): Point => ({ x: places[v].x, y: places[v].y + portOffset(nodes[v].height, port, nodes[v].ins) });
  const nets = new Map<string, number>();
  const wires: Wire[] = edges.map((e) => {
    const key = `${e.from} ${e.out}`;
    if (!nets.has(key)) nets.set(key, nets.size);
    return { net: nets.get(key)!, from: outAt(e.from, e.out), fromRect: e.from, to: inAt(e.to, e.in), toRect: e.to };
  });
  const found = routes(rects, wires, d.blocks.some((b) => b.place), previous && kept(previous, d, rects, wires));

  const trunks = [...nets.values()].map((net) => {
    const own = wires.flatMap((w, i) => (w.net === net ? [i] : []));
    // A line that has no free route takes no part in the trunk and its dots.
    const clean = own.filter((i) => found[i].clean).map((i) => found[i].points);
    return { from: d.lines[own[0]].from, lines: own.map((i) => d.lines[i].id), points: clean.length ? sharedStart(clean) : [], dots: dotsOf(clean) };
  });
  const firstIn = d.blocks.length;
  const firstOut = firstIn + d.inPorts.length;
  const routed = new Map(d.lines.map((l, i) => [l.id, found[i]]));
  // By the block itself, not its id: two blocks can have one id.
  const blocks = new Map(d.blocks.map((b, i) => [b, places[i]]));
  const ins = new Map(d.inPorts.map((id, i) => [id, outAt(firstIn + i, 0)]));
  const outs = new Map(d.outPorts.map((id, i) => [id, inAt(firstOut + i, 0)]));
  return {
    leftOut,
    blocks: given.blocks.map((b) => ({ id: b.id, x: blocks.get(b)!.x, y: blocks.get(b)!.y, width: b.width, height: b.height })),
    inPorts: d.inPorts.map((id) => ({ id, ...ins.get(id)! })),
    outPorts: d.outPorts.map((id) => ({ id, ...outs.get(id)! })),
    lines: given.lines.flatMap(({ id }) => (routed.has(id) ? [{ id, ...routed.get(id)! }] : [])),
    trunks,
  };
}

/** The values that are more than once in the list. */
const twice = (values: string[]): Set<string> => {
  const seen = new Set<string>();
  return new Set(values.filter((v) => seen.has(v) || !seen.add(v)));
};

/**
 * The diagram without the lines that cannot be drawn, and the parent's ports each once. A line is left out when an end
 * is not there, or when it is not known which is meant because an id is there twice.
 */
function usable(d: Diagram): { d: Diagram; leftOut: LeftOut[] } {
  const leftOut: LeftOut[] = [];
  const name = (kind: LeftOut['kind'], ids: Iterable<string>, reason: string) => { for (const id of ids) leftOut.push({ kind, id, reason }); };
  const blocksTwice = twice(d.blocks.map((b) => b.id));
  const linesTwice = twice(d.lines.map((l) => l.id));
  name('block', blocksTwice, 'Two blocks have this ID.');
  name('line', linesTwice, 'Two lines have this ID.');
  name('port', [...twice(d.inPorts), ...twice(d.outPorts)], 'Two ports of the parent have this ID.');
  const blocks = new Map<string, ArrangeBlock>(d.blocks.map((b) => [b.id, b]));
  for (const b of d.blocks) name('port', [...twice(b.inPorts), ...twice(b.outPorts)], `Two ports of block ${b.id} have this ID.`);
  const inPorts = [...new Set(d.inPorts)];
  const outPorts = [...new Set(d.outPorts)];
  const wrong = (ref: PortRef, side: 'from' | 'to'): string | undefined => {
    const missing = `There is no port at its end "${side}".`;
    if (ref.block === undefined) {
      const list = side === 'from' ? d.inPorts : d.outPorts;
      if (!list.includes(ref.port)) return missing;
      return list.indexOf(ref.port) === list.lastIndexOf(ref.port) ? undefined : `The port at its end "${side}" has an ID that is there twice.`;
    }
    const ports = blocks.get(ref.block)?.[side === 'from' ? 'outPorts' : 'inPorts'] ?? [];
    if (blocksTwice.has(ref.block)) return `The block at its end "${side}" has an ID that two blocks have.`;
    if (!ports.includes(ref.port)) return missing;
    return ports.indexOf(ref.port) === ports.lastIndexOf(ref.port) ? undefined : `The port at its end "${side}" has an ID that is there twice.`;
  };
  const lines = d.lines.filter((l) => {
    if (linesTwice.has(l.id)) return false;
    const reason = wrong(l.from, 'from') ?? wrong(l.to, 'to');
    if (reason) name('line', [l.id], reason);
    return !reason;
  });
  leftOut.sort((a, b) => byId(a.kind, b.kind) || byId(a.id, b.id) || byId(a.reason, b.reason));
  return { d: { blocks: d.blocks, lines, inPorts, outPorts }, leftOut };
}

/** A line this near to a moved block is routed again: nearer, it could lie on the stub of a port of that block. */
const MOVED_NEAR = STUB + CLEAR;

/** For each wire, the route that it had before and can keep. */
function kept(previous: Arrangement, d: Diagram, rects: Rect[], wires: Wire[]): (Point[] | undefined)[] {
  const stood = new Set([
    ...previous.blocks.map((b) => `block ${b.id} ${b.x} ${b.y} ${b.width} ${b.height}`),
    ...previous.inPorts.map((p) => `in ${p.id} ${p.x} ${p.y}`),
    ...previous.outPorts.map((p) => `out ${p.id} ${p.x} ${p.y}`),
  ]);
  const keys = [
    ...d.blocks.map((b, i) => `block ${b.id} ${rects[i].x} ${rects[i].y} ${b.width} ${b.height}`),
    ...d.inPorts.map((id, i) => `in ${id} ${rects[d.blocks.length + i].x + PORT_WIDTH} ${rects[d.blocks.length + i].y + PORT_HEIGHT / 2}`),
    ...d.outPorts.map((id, i) => `out ${id} ${rects[d.blocks.length + d.inPorts.length + i].x} ${rects[d.blocks.length + d.inPorts.length + i].y + PORT_HEIGHT / 2}`),
  ];
  // Also a block that is new or has another size.
  const moved = rects.filter((_, i) => !stood.has(keys[i]));
  const old = new Map(previous.lines.map((l) => [l.id, l]));
  const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
  return d.lines.map((l, i) => {
    const line = old.get(l.id);
    if (!line?.clean || !same(line.points[0], wires[i].from) || !same(line.points.at(-1)!, wires[i].to)) return undefined;
    const near = line.points.slice(1).some((b, k) => {
      const a = line.points[k];
      return moved.some((r) => Math.max(a.x, b.x) > r.x - MOVED_NEAR && Math.min(a.x, b.x) < r.x + r.width + MOVED_NEAR
        && Math.max(a.y, b.y) > r.y - MOVED_NEAR && Math.min(a.y, b.y) < r.y + r.height + MOVED_NEAR);
    });
    return near ? undefined : line.points;
  });
}

/** By the code of each character, so that the language of the computer does not change the order. */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The lines go by their out port and then their in port, so that the lines of one out port are in a fixed order too.
 * The ports of the parent keep their order. Two blocks with one id go by what they hold.
 */
function sortedById(d: Diagram): Diagram {
  const end = (a: PortRef, b: PortRef) => byId(a.block ?? '', b.block ?? '') || byId(a.port, b.port);
  return {
    blocks: [...d.blocks].sort((a, b) => byId(a.id, b.id) || byId(JSON.stringify(a), JSON.stringify(b))),
    lines: [...d.lines].sort((a, b) => end(a.from, b.from) || end(a.to, b.to) || byId(a.id, b.id)),
    inPorts: d.inPorts,
    outPorts: d.outPorts,
  };
}
