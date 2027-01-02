import type { Arrangement, Diagram, Point } from '../../../src/core/blocks/arrange';
import { PORT_HEIGHT, PORT_WIDTH, portOffset } from '../../../src/core/blocks/arrange/sizes';

/** What can be wrong with an arranged picture. Each function gives a text for each fault. */

const parts = (points: Point[]) => points.slice(1).map((b, i) => [points[i], b] as const);

/** A line that runs through a block or the mark of a port of the parent, or touches one. Only its two ends may touch, each at its own block. */
export function crossings(d: Diagram, a: Arrangement): string[] {
  const rects = [
    ...d.blocks.map((b, i) => ({ id: b.id, text: `block ${b.id}`, x: a.blocks[i].x, y: a.blocks[i].y, width: b.width, height: b.height })),
    ...a.inPorts.map((p) => ({ id: `in:${p.id}`, text: `port ${p.id}`, x: p.x - PORT_WIDTH, y: p.y - PORT_HEIGHT / 2, width: PORT_WIDTH, height: PORT_HEIGHT })),
    ...a.outPorts.map((p) => ({ id: `out:${p.id}`, text: `port ${p.id}`, x: p.x, y: p.y - PORT_HEIGHT / 2, width: PORT_WIDTH, height: PORT_HEIGHT })),
  ];
  return a.lines.flatMap((l, n) => parts(l.points).flatMap(([p, q], i, all) => rects.flatMap((r) => {
    const { from, to } = d.lines[n];
    const own = (i === 0 && r.id === (from.block ?? `in:${from.port}`)) || (i === all.length - 1 && r.id === (to.block ?? `out:${to.port}`));
    // Less than nothing for the own block, so that the end may touch it. A little more than nothing for the others.
    const room = own ? -0.5 : 0.5;
    const hit = Math.max(p.x, q.x) > r.x - room && Math.min(p.x, q.x) < r.x + r.width + room && Math.max(p.y, q.y) > r.y - room && Math.min(p.y, q.y) < r.y + r.height + room;
    return hit ? [`line ${l.id} crosses ${r.text}`] : [];
  })));
}

export function sharedParts(d: Diagram, a: Arrangement): string[] {
  const all = a.lines.flatMap((l, n) => parts(l.points).map(([p, q]) => {
    const level = p.y === q.y;
    const [lo, hi] = [level ? Math.min(p.x, q.x) : Math.min(p.y, q.y), level ? Math.max(p.x, q.x) : Math.max(p.y, q.y)];
    return { id: l.id, from: `${d.lines[n].from.block ?? ''}.${d.lines[n].from.port}`, level, at: level ? p.y : p.x, lo, hi };
  }));
  return all.flatMap((s, i) => all.slice(i + 1).filter((t) => t.from !== s.from && t.level === s.level && Math.abs(t.at - s.at) < 1 && Math.min(s.hi, t.hi) - Math.max(s.lo, t.lo) >= 0)
    .map((t) => `lines ${s.id} and ${t.id} lie on each other`));
}

/** Each line starts at its out port and goes right, ends at its in port going right, and turns only at right angles. */
export function badShapes(d: Diagram, a: Arrangement): string[] {
  const at = (ref: Diagram['lines'][number]['from'], side: 'from' | 'to'): Point => {
    if (ref.block === undefined) return (side === 'from' ? a.inPorts : a.outPorts).find((p) => p.id === ref.port)!;
    const i = d.blocks.findIndex((b) => b.id === ref.block);
    const ports = side === 'from' ? d.blocks[i].outPorts : d.blocks[i].inPorts;
    return { x: a.blocks[i].x + (side === 'from' ? d.blocks[i].width : 0), y: a.blocks[i].y + portOffset(d.blocks[i].height, ports.indexOf(ref.port), ports.length) };
  };
  return a.lines.flatMap((l, n) => {
    const [first, last] = [l.points[0], l.points.at(-1)!];
    const same = (p: Point, q: Point) => p.x === q.x && p.y === q.y;
    const faults = [
      ...(same(first, at(d.lines[n].from, 'from')) ? [] : ['does not start at its out port']),
      ...(same(last, at(d.lines[n].to, 'to')) ? [] : ['does not end at its in port']),
      ...(parts(l.points).every(([p, q]) => (p.x === q.x) !== (p.y === q.y)) ? [] : ['has a step that is not at a right angle']),
      ...(l.points[1].y === first.y && l.points[1].x > first.x ? [] : ['does not leave to the right']),
      ...(l.points.at(-2)!.y === last.y && l.points.at(-2)!.x < last.x ? [] : ['does not enter from the left']),
    ];
    return faults.map((f) => `line ${l.id} ${f}`);
  });
}

export function overlaps(d: Diagram, a: Arrangement): string[] {
  return d.blocks.flatMap((b, i) => d.blocks.slice(i + 1).flatMap((c, k) => {
    const [p, q] = [a.blocks[i], a.blocks[i + 1 + k]];
    return p.x < q.x + c.width && q.x < p.x + b.width && p.y < q.y + c.height && q.y < p.y + b.height ? [`blocks ${b.id} and ${c.id} overlap`] : [];
  }));
}

export const faults = (d: Diagram, a: Arrangement): string[] => [
  ...a.lines.filter((l) => !l.clean).map((l) => `line ${l.id} has no free route`),
  ...crossings(d, a), ...sharedParts(d, a), ...badShapes(d, a), ...overlaps(d, a),
];
