import { placesOf, type Edge, type Node } from './layout';
import { routes, type Wire } from './route';
import { FARTHEST, PORT_HEIGHT, PORT_WIDTH, portOffset } from './sizes';
import { dotsOf, sharedStart } from './trunk';
import type { Arrangement, Diagram, Point, PortRef } from './types';

export type { ArrangeBlock, ArrangeLine, Arrangement, Diagram, Point, PortRef, RoutedLine, Trunk } from './types';

/**
 * Places for the blocks of one diagram, and a route for each line (issue 442).
 *
 * The same diagram always gives the same picture, also when its lists are in another order, as after a merge: wherever
 * two things are equal, their ids decide. Only the order of the ports of a block counts, as it is given. The answer has
 * blocks, ports and lines in the order of the given lists.
 */
export function arrange(given: Diagram): Arrangement {
  const d = sortedById(given);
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
  const end = (ref: PortRef, side: 'from' | 'to', line: string): [node: number, port: number] => {
    if (ref.block === undefined) {
      const i = (side === 'from' ? d.inPorts : d.outPorts).indexOf(ref.port);
      if (i >= 0) return [d.blocks.length + (side === 'from' ? 0 : d.inPorts.length) + i, 0];
    } else {
      const node = blockAt.get(ref.block);
      const port = node === undefined ? -1 : d.blocks[node][side === 'from' ? 'outPorts' : 'inPorts'].indexOf(ref.port);
      if (port >= 0) return [node!, port];
    }
    throw new Error(`Line ${line} has no port at its end "${side}".`);
  };
  const edges: Edge[] = d.lines.map((l) => {
    const [from, out] = end(l.from, 'from', l.id);
    const [to, into] = end(l.to, 'to', l.id);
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
  const found = routes(rects, wires, d.blocks.some((b) => b.place));

  const trunks = [...nets.values()].map((net) => {
    const own = wires.flatMap((w, i) => (w.net === net ? [i] : []));
    // A line that has no free route takes no part in the trunk and its dots.
    const clean = own.filter((i) => found[i].clean).map((i) => found[i].points);
    return { from: d.lines[own[0]].from, lines: own.map((i) => d.lines[i].id), points: clean.length ? sharedStart(clean) : [], dots: dotsOf(clean) };
  });
  const firstIn = d.blocks.length;
  const firstOut = firstIn + d.inPorts.length;
  const routed = new Map(d.lines.map((l, i) => [l.id, found[i]]));
  const blocks = new Map(d.blocks.map((b, i) => [b.id, places[i]]));
  const ins = new Map(d.inPorts.map((id, i) => [id, outAt(firstIn + i, 0)]));
  const outs = new Map(d.outPorts.map((id, i) => [id, inAt(firstOut + i, 0)]));
  return {
    blocks: given.blocks.map(({ id }) => ({ id, x: blocks.get(id)!.x, y: blocks.get(id)!.y })),
    inPorts: given.inPorts.map((id) => ({ id, ...ins.get(id)! })),
    outPorts: given.outPorts.map((id) => ({ id, ...outs.get(id)! })),
    lines: given.lines.map(({ id }) => ({ id, ...routed.get(id)! })),
    trunks,
  };
}

/** By the code of each character, so that the language of the computer does not change the order. */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The lines go by their out port and then their in port, so that the lines of one out port are in a fixed order too. */
function sortedById(d: Diagram): Diagram {
  const end = (a: PortRef, b: PortRef) => byId(a.block ?? '', b.block ?? '') || byId(a.port, b.port);
  return {
    blocks: [...d.blocks].sort((a, b) => byId(a.id, b.id)),
    lines: [...d.lines].sort((a, b) => end(a.from, b.from) || end(a.to, b.to) || byId(a.id, b.id)),
    inPorts: [...d.inPorts].sort(byId),
    outPorts: [...d.outPorts].sort(byId),
  };
}
