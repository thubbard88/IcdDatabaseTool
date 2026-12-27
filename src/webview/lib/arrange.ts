import type { Bus, Device, Project } from '../../core/model/types';
import { barRoom } from './barRows';
import { FRAME_HEAD, FRAME_PAD, GAP, redundancyOf, type RedundancyFrame } from './redundancyFrames';
import { BAR_H, boundsOf, busSummary, CANVAS_PAD, CARD_H, CARD_W, CROSS_GAP, dropLabel, LINE_STEP, topology, type BusBox, type Card, type Line, type Point, type TopologyGeometry } from '../../core/topology';

/**
 * The drawing of every LRU and bus where the places that the project keeps make no readable one: they are given one by
 * one as LRUs are added, so they can end in one column with the lines of some behind the names of others (issue 381).
 *
 * The LRUs stand in rows across the width, those of a subsystem and of a redundancy group together, half of the rows
 * above the buses and half below. A line of a row further out goes down between two LRUs, never behind one.
 */

/** The name of a subsystem, over or under the first of its LRUs in a row. */
export interface Caption { subsystem: string; name: string; /** The name stands higher up already: one row cannot hold them all. */ more?: boolean; x: number; y: number; w: number }
export interface Arranged { g: TopologyGeometry; frames: RedundancyFrame[]; captions: Caption[] }

const CAPTION_H = 20;
/** Between two LRUs, or groups, and the most that is left between them to fill the width. */
const BETWEEN = 40;
const WIDEST = 130;
/** Between two lines beside each other, and the least that tells them apart. */
const STEP = 8;
const LEAST = 4;
/** Between two levels on which lines go sideways, and room before the first and after the last. */
const TRACK = 7;
const BAND = 18;
/** From one line of bars to the next: each line between them is seen between its gaps. */
const PITCH = BAR_H + 2 * CROSS_GAP + 12;
/** Where no width is known yet. */
const USUAL = 1200;

interface Unit { group?: string; members: Device[]; subsystem: string; w: number }

function unitsOf(p: Project): Unit[] {
  const group = new Map(redundancyOf(p.devices).filter((x) => x.members.length > 1).flatMap((x) => x.members.map((id) => [id, x] as const)));
  const byId = new Map(p.devices.map((d) => [d.id, d]));
  const place = new Map(p.subsystems.map((s, i) => [s.id, i]));
  const done = new Set<string>();
  const units = p.devices.flatMap((d): Unit[] => {
    if (done.has(d.id)) return [];
    const own = group.get(d.id);
    const members = own ? own.members.map((id) => byId.get(id)!) : [d];
    members.forEach((m) => done.add(m.id));
    return [{ ...(own ? { group: own.group } : {}), members, subsystem: d.subsystemId && place.has(d.subsystemId) ? d.subsystemId : '', w: members.length * CARD_W + (members.length - 1) * GAP + (own ? 2 * FRAME_PAD : 0) }];
  });
  const at = (u: Unit) => place.get(u.subsystem) ?? place.size;
  return units.map((u, i) => ({ u, i })).sort((a, b) => at(a.u) - at(b.u) || a.i - b.i).map(({ u }) => u);
}

const widthOf = (row: Unit[]) => row.reduce((n, u) => n + u.w, 0) + (row.length - 1) * BETWEEN;
/** What is not split over rows: the LRUs of a subsystem that one row can hold, so that its name stands once. */
function blocksOf(units: Unit[], width: number): Unit[][] {
  const runs: Unit[][] = [];
  for (const u of units) { const last = runs.at(-1); if (u.subsystem && last?.[0].subsystem === u.subsystem) last.push(u); else runs.push([u]); }
  return runs.flatMap((run) => (widthOf(run) <= width ? [run] : run.map((u) => [u])));
}
function filled(blocks: Unit[][], width: number): Unit[][] {
  const rows: Unit[][] = [];
  for (const block of blocks) { const last = rows.at(-1); if (last && widthOf([...last, ...block]) <= width) last.push(...block); else rows.push([...block]); }
  return rows;
}
/** As few rows as the width allows, all of about one length. */
function rowsIn(units: Unit[], width: number): Unit[][] {
  const blocks = blocksOf(units, width);
  const most = filled(blocks, width).length;
  let [low, high] = [Math.max(...blocks.map(widthOf)), Math.max(width, ...blocks.map(widthOf))];
  while (high - low > 8) { const mid = (low + high) / 2; if (filled(blocks, mid).length <= most) high = mid; else low = mid; }
  return filled(blocks, high);
}

/** Takes the free place that is nearest to the wanted one, so that no line lies on another. */
function placesFree(): (wanted: number, from: number, to: number) => number {
  const taken: number[] = [];
  return (wanted, from, to) => {
    const far = (x: number) => Math.min(Infinity, ...taken.map((t) => Math.abs(t - x)));
    let best = wanted;
    for (let by = 0; by <= to - from; by++) {
      const near = [wanted + by, wanted - by].filter((x) => x >= from && x <= to);
      const free = near.find((x) => far(x) >= LEAST);
      if (free !== undefined) { best = free; break; }
      for (const x of near) if (far(x) > far(best)) best = x;
    }
    taken.push(best);
    return best;
  };
}

/** One line from an LRU to a bus. `gaps` are those between the LRUs of the rows on its way, from the outside in. */
interface Wire { device: Device; bus: Bus; row: number; gaps: number[]; start: number; at: number[] }
interface Half { rows: Unit[][]; /** Where each LRU begins. */ x: Map<Device, number>; /** The gaps of each row: their middles and how wide they are. */ gaps: { mid: number; w: number }[][]; units: Map<Unit, number>; wires: Wire[] }

/** The rows of one side, the outermost first, with a way in for every line. */
function half(p: Project, rows: Unit[][], width: number): Half {
  const wires = rows.flatMap((row, i) => row.flatMap((u) => u.members).flatMap((device) => p.buses.filter((b) => device.ports.some((port) => port.bus === b.name)).map((bus): Wire => ({ device, bus, row: i, gaps: [], start: 0, at: [] }))));
  const x = new Map<Device, number>();
  const units = new Map<Unit, number>();
  let gaps: Half['gaps'] = [];
  const lay = () => {
    gaps = rows.map((row, i) => {
      const through = Array.from({ length: row.length + 1 }, (_, k) => wires.filter((w) => w.row < i && w.gaps[i - w.row - 1] === k).length);
      const need = through.map((n, k) => (k && k < row.length ? Math.max(BETWEEN, 24 + (n - 1) * STEP) : n ? 12 + n * STEP : 0));
      const spare = row.length > 1 ? Math.max(0, width - row.reduce((n, u) => n + u.w, 0) - need.reduce((a, b) => a + b, 0)) / (row.length - 1) : 0;
      const w = need.map((n, k) => (k && k < row.length ? Math.max(n, Math.min(WIDEST, n + spare)) : n));
      let left = 0;
      return w.map((gap, k) => {
        const mid = left + gap / 2;
        left += gap;
        const u = row[k];
        if (u) { units.set(u, left); u.members.forEach((d, n) => x.set(d, left + (u.group === undefined ? 0 : FRAME_PAD) + n * (CARD_W + GAP))); left += u.w; }
        return { mid, w: gap };
      });
    });
  };
  lay();
  // The nearest gap of each row on the way, where the rows stand before the lines need any room.
  for (const w of wires) {
    let at = x.get(w.device)! + CARD_W / 2;
    for (let i = w.row + 1; i < rows.length; i++) {
      const reach = [...gaps[i]];
      if (!reach.at(-1)!.w) reach[reach.length - 1] = { mid: reach.at(-1)!.mid + 10, w: 0 };
      const k = reach.reduce((best, g, n) => (Math.abs(g.mid - at) < Math.abs(reach[best].mid - at) ? n : best), 0);
      w.gaps.push(k);
      at = reach[k].mid;
    }
  }
  lay();
  return { rows, x, gaps, units, wires };
}

/** Where each line runs up and down. No two lines of the drawing share a place. */
function runs({ rows, x, gaps, wires }: Half, free: ReturnType<typeof placesFree>): void {
  for (let i = 1; i < rows.length; i++) gaps[i].forEach(({ mid, w }, k) => {
    const own = wires.filter((y) => y.gaps[i - y.row - 1] === k).sort((a, b) => (a.at.at(-1) ?? x.get(a.device)!) - (b.at.at(-1) ?? x.get(b.device)!));
    own.forEach((y, n) => y.at.push(free(Math.round(mid + (n - (own.length - 1) / 2) * STEP), mid - w / 2 + 4, mid + w / 2 - 4)));
  });
  for (const device of x.keys()) {
    const own = wires.filter((y) => y.device === device);
    const [left, step] = [x.get(device)!, Math.min(LINE_STEP, (CARD_W - 2 * LINE_STEP) / Math.max(1, own.length))];
    own.sort((a, b) => (a.at[0] ?? 0) - (b.at[0] ?? 0)).forEach((y, n) => { y.start = free(Math.round(left + CARD_W / 2 + (n - (own.length - 1) / 2) * step), left + LINE_STEP, left + CARD_W - LINE_STEP); });
  }
}

/** The level of each step sideways between a row and the next, so that none lies on another. */
function levels(steps: { wire: Wire; from: number; to: number }[]): { of: Map<Wire, number>; count: number } {
  const ends: number[] = [];
  const of = new Map<Wire, number>();
  for (const { wire, from, to } of [...steps].sort((a, b) => Math.min(a.from, a.to) - Math.min(b.from, b.to))) {
    const [a, b] = [Math.min(from, to), Math.max(from, to)];
    let n = ends.findIndex((end) => end + LEAST < a);
    if (n < 0) n = ends.length;
    ends[n] = b;
    of.set(wire, n);
  }
  return { of, count: ends.length };
}

export function arranged(p: Project, room = 0): Arranged {
  const width = Math.max(CARD_W, (room || USUAL) - 2 * CANVAS_PAD);
  const units = unitsOf(p);
  const rows = units.length ? rowsIn(units, width) : [];
  const above = Math.ceil(rows.length / 2);
  // Both sides are worked out from the outside in, so the lower one is turned over.
  const sides = [half(p, rows.slice(0, above), width), half(p, rows.slice(above).reverse(), width)];
  const free = placesFree();
  sides.forEach((s) => runs(s, free));

  /** How far from the buses each row and each step sideways is, on one side. */
  const heights = sides.map((s) => {
    const framed = s.rows.map((row) => row.some((u) => u.group !== undefined));
    const steps = s.rows.map((_, i) => levels(i === s.rows.length - 1 ? [] : s.wires.flatMap((wire) => { const k = i - wire.row; return k < 0 ? [] : [{ wire, from: k ? wire.at[k - 1] : wire.start, to: wire.at[k] }].filter((x) => x.from !== x.to); })));
    const row: number[] = [];
    let y = 0;
    const captioned = p.subsystems.length > 0;
    for (let i = s.rows.length - 1; i >= 0; i--) {
      // Outwards from the buses: the lines, the foot of the frames, the LRUs, the heads, and the names of the subsystems.
      y += (i === s.rows.length - 1 ? 2 * BAND : 2 * BAND + steps[i].count * TRACK) + (framed[i] ? FRAME_PAD : 0);
      row[i] = y;
      y += CARD_H + (framed[i] ? FRAME_PAD + FRAME_HEAD : 0) + (captioned ? CAPTION_H : 0);
    }
    return { row, steps, framed, total: y };
  });

  // The buses, those that only the upper LRUs are on first.
  const ends = new Map<string, number[]>();
  const side = new Map<string, Set<number>>();
  sides.forEach((s, n) => s.wires.forEach((w) => { ends.set(w.bus.name, [...(ends.get(w.bus.name) ?? []), w.at.at(-1) ?? w.start]); side.set(w.bus.name, (side.get(w.bus.name) ?? new Set()).add(n)); }));
  const level = (b: Bus) => { const on = side.get(b.name); return !on || on.size > 1 ? 1 : on.has(0) ? 0 : 2; };
  const total = Math.max(width, ...sides.flatMap((s) => s.gaps.map((row, i) => row.reduce((n, g) => n + g.w, 0) + s.rows[i].reduce((n, u) => n + u.w, 0))));
  const top = heights[0].total;
  const lines: { x: number; w: number }[][] = [];
  const boxes = [...p.buses].sort((a, b) => level(a) - level(b)).map((bus): BusBox => {
    const summary = busSummary(p, bus);
    const xs = ends.get(bus.name) ?? [];
    const [from, to] = xs.length ? [Math.min(...xs) - GAP, Math.max(...xs) + GAP] : [0, 0];
    const w = Math.max(to - from, barRoom(`${bus.name} · ${summary}`));
    const x = Math.max(0, Math.min(from, total - w));
    let n = lines.findIndex((line) => line.every((o) => x + w + GAP <= o.x || o.x + o.w + GAP <= x));
    if (n < 0) { n = lines.length; lines.push([]); }
    lines[n].push({ x, w });
    return { bus: bus.name, kind: bus.diagram.kind === 'stub' ? 'stub' : 'bar', x, y: top + n * PITCH, w, color: bus.color, fill: bus.fill, summary };
  });
  const low = top + Math.max(0, lines.length - 1) * PITCH + (lines.length ? BAR_H : 0);

  const boxOf = new Map(boxes.map((b) => [b.bus, b]));
  const drawn = sides.flatMap((s, n) => {
    const h = heights[n];
    /** A distance from the buses as a place on the drawing. */
    const y = (from: number) => (n ? low + from : top - from);
    return s.wires.map(({ device, bus, row, at, start }, _i, all): Line => {
      const wire = all[_i];
      const box = boxOf.get(bus.name)!;
      const points: Point[] = [[start, y(h.row[row])]];
      let x = start;
      at.forEach((next, k) => {
        const n0 = h.steps[row + k].of.get(wire);
        // Below the LRUs of its row and above what stands over the next one.
        if (n0 !== undefined) { const turn = y(h.row[row + k] - BAND - (h.framed[row + k] ? FRAME_PAD : 0) - n0 * TRACK); points.push([x, turn], [next, turn]); }
        x = next;
      });
      const end = n ? box.y + BAR_H : box.y;
      points.push([x, end]);
      const [a, b] = [Math.min(end, y(0)), Math.max(end, y(0))];
      const crosses = boxes.filter((o) => o !== box && x > o.x - CROSS_GAP && x < o.x + o.w + CROSS_GAP && o.y >= a && o.y + BAR_H <= b).map((o) => o.y).sort((c, d) => c - d);
      return { bus: bus.name, color: bus.color, points, ...(crosses.length ? { crosses } : {}), arrow: false, dashed: bus.diagram.kind === 'stub', label: `${dropLabel(device.id, bus.name)}${bus.draft ? ', provisional link' : ''}` };
    });
  });

  const names = new Map(p.subsystems.map((s) => [s.id, s.name]));
  const cards: Card[] = [];
  const frames: RedundancyFrame[] = [];
  const captions: Caption[] = [];
  sides.forEach((s, n) => s.rows.forEach((row, i) => {
    const h = heights[n];
    const y = n ? low + h.row[i] : top - h.row[i] - CARD_H;
    const out = h.framed[i] ? FRAME_PAD + FRAME_HEAD : 0;
    row.forEach((u, k) => {
      for (const d of u.members) cards.push({ id: d.id, title: d.title, x: s.x.get(d)!, y });
      const x = s.units.get(u)!;
      if (u.group !== undefined) frames.push({ group: u.group, members: u.members.map((d) => d.id), x, y: n ? y - FRAME_PAD : y - FRAME_PAD - FRAME_HEAD, w: u.w, h: CARD_H + 2 * FRAME_PAD + FRAME_HEAD, ...(n ? { foot: true } : {}) });
      if (u.subsystem && row[k - 1]?.subsystem !== u.subsystem) captions.push({ subsystem: u.subsystem, name: names.get(u.subsystem)!, x, y: n ? y + CARD_H + out : y - out - CAPTION_H, w: u.w });
    });
  }));
  const named = new Set<string>();
  for (const c of [...captions].sort((a, b) => a.y - b.y || a.x - b.x)) { if (named.has(c.subsystem)) c.more = true; named.add(c.subsystem); }
  const bounds = boundsOf(cards, boxes, drawn, captions.map((c) => ({ bus: '', color: '', text: '', x: c.x, y: c.y, w: c.w })));
  return { g: { cards, boxes, lines: drawn, labels: [], entries: topology(p).entries, bounds }, frames, captions };
}

/** Whether the places that the project keeps make a drawing in which each line and name can be read, and that uses the width. */
export function isReadable(g: TopologyGeometry): boolean {
  const { cards } = g;
  const behind = ([[ax, ay], [bx, by]]: [Point, Point]) => cards.some((c) => Math.max(ax, bx) > c.x + 1 && Math.min(ax, bx) < c.x + CARD_W - 1 && Math.max(ay, by) > c.y + 1 && Math.min(ay, by) < c.y + CARD_H - 1);
  if (g.lines.some((l) => l.points.slice(1).some((to, i) => behind([l.points[i], to])))) return false;
  const over = cards.some((a, i) => cards.slice(i + 1).some((b) => Math.abs(a.x - b.x) < CARD_W && Math.abs(a.y - b.y) < CARD_H)) || cards.some((c) => g.boxes.some((b) => c.x < b.x + b.w && b.x < c.x + CARD_W && c.y < b.y + BAR_H && b.y < c.y + CARD_H));
  // More than two below each other and none beside them leave most of the width empty.
  return !over && (cards.length < 2 || new Set(cards.map((c) => c.x)).size >= Math.min(cards.length, 3));
}
