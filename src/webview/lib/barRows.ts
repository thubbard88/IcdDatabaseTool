import type { Project } from '../../core/model/types';
import { FRAME_HEAD, FRAME_PAD, GAP, type RedundancyFrame } from './redundancyFrames';
import { devicesOn } from '../../core/routing';
import { BAR_H, busSummary, CARD_W, lineReach } from '../../core/topology';

/**
 * Bars that would cover each other on Topology, on lines of their own, and what
 * is under them further down. Only the drawing moves, as with the groups.
 */

/** From one line of bars to the next, with room for a label between them. */
const LINE = BAR_H + 32;
/** What a bar needs for its text on one line, at 14 px and with room at the sides. Some letters are wider, so on the safe side. */
export const barRoom = (text: string) => Math.ceil(text.length * 7.4 + 36);

interface Box { i: number; kind: 'bar' | 'stub'; x: number; y: number; w: number }

export function barsApart({ project: p, frames }: { project: Project; frames: RedundancyFrame[] }): { project: Project; frames: RedundancyFrame[] } {
  const boxes = p.buses.flatMap((bus, i): Box[] => {
    const g = bus.diagram;
    if (g.kind === 'link') return [];
    if (g.kind === 'stub') return [{ i, ...g }];
    // A bar reaches as far as the LRUs that hang on it.
    const drops = devicesOn(p, bus.name).map((d) => ({ at: d.diagram.x + CARD_W / 2, by: Math.max(GAP, lineReach(new Set(d.ports.map((port) => port.bus)).size)) }));
    const x = Math.min(g.x, ...drops.map(({ at, by }) => at - by));
    return [{ i, ...g, x, w: Math.max(g.x + g.w - x, ...drops.map(({ at, by }) => at + by - x), barRoom(`${bus.name} · ${busSummary(p, bus)}`)) }];
  });
  const rows: Box[][] = [];
  let bottom = -Infinity;
  for (const x of [...boxes].sort((a, b) => a.y - b.y)) {
    if (x.y < bottom) rows.at(-1)!.push(x); else rows.push([x]);
    bottom = Math.max(bottom, x.y + BAR_H);
  }
  /** Where a row starts, and how much lower what is under it goes. */
  const added: { top: number; by: number }[] = [];
  const lower = (y: number) => added.reduce((n, r) => (y > r.top ? n + r.by : n), 0);
  const place = new Map<number, { x: number; y: number; w: number }>();
  for (const row of rows) {
    const lines: Box[][] = [];
    // A stub is beside its LRU, so it stays on the first line if one can.
    for (const x of [...row].sort((a, b) => Number(b.kind === 'stub') - Number(a.kind === 'stub'))) {
      const free = lines.find((line) => line.every((o) => x.x + x.w + GAP <= o.x || o.x + o.w + GAP <= x.x));
      if (free) free.push(x); else lines.push([x]);
    }
    const top = row[0].y;
    const from = lower(top);
    lines.forEach((line, n) => line.forEach((x) => place.set(x.i, { x: x.x, w: x.w, y: (lines.length > 1 ? top + n * LINE : x.y) + from })));
    if (lines.length > 1) added.push({ top, by: (lines.length - 1) * LINE });
  }
  if (boxes.every((x) => { const [was, now] = [p.buses[x.i].diagram as Omit<Box, 'i'>, place.get(x.i)!]; return was.x === now.x && was.y === now.y && was.w === now.w; })) return { project: p, frames };
  return {
    project: {
      ...p, buses: p.buses.map((bus, i) => (place.has(i) ? { ...bus, diagram: { ...bus.diagram, ...place.get(i)! } } : bus)),
      devices: p.devices.map((d) => (lower(d.diagram.y) ? { ...d, diagram: { ...d.diagram, y: d.diagram.y + lower(d.diagram.y) } } : d)),
    },
    // With its cards, which start under its head.
    frames: frames.map((f) => ({ ...f, y: f.y + lower(f.y + FRAME_PAD + FRAME_HEAD) })),
  };
}
