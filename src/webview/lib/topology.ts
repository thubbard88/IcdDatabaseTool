import type { Bus, Device, Project } from '../../core/model/types';
import { directionOf, endpointsOf, receives, sends, type Endpoint } from './ports';
import { carriesChannels } from '../../core/protocols';
import { devicesOn, plural, realizationsOn } from './routing';

/**
 * Geometry for the device connectivity diagram. Pure: positions come from
 * `device.diagram` and `bus.diagram`; everything else is derived here.
 */

export const CARD_W = 200;
export const CARD_H = 88;
export const BAR_H = 40;
/** How far above the higher device an `over` route runs. */
export const ROUTE_RISE = 48;
/** Arrow lines stop this short of their target; the arrowhead fills the gap. */
export const ARROW_GAP = 5;
/** What a line leaves free of a bar that it only crosses, or passes this close to the end of. */
export const CROSS_GAP = 8;
/** Link labels sit this far above their line. */
export const LABEL_RISE = 28;
export const LABEL_H = 16;
export const CANVAS_PAD = 24;

export type Point = [x: number, y: number];

export interface Card {
  id: string;
  title: string;
  x: number;
  y: number;
}

/** A bar or stub box drawn for a bus. */
export interface BusBox {
  bus: string;
  kind: 'bar' | 'stub';
  x: number;
  y: number;
  w: number;
  color: string;
  fill: string;
  /** Text after the bus name: "CAN, 500 kbit/s · 4 devices · 5 messages". */
  summary: string;
}

export interface Line {
  bus: string;
  color: string;
  points: Point[];
  /** Tops of the bars that a drop only crosses, on the way to its own. */
  crosses?: number[];
  arrow: boolean;
  dashed: boolean;
  /** Accessible description, or undefined for segments that repeat another line's meaning. */
  label?: string;
}

/** What `label` says of a line, for whoever looks for the one of a device. */
export const dropLabel = (device: string, bus: string) => `${device} connects to ${bus}`;
export const linkLabel = (from: string, to: string, bus: string) => `From ${from} to ${to} over ${bus}`;

/** Text label for a link bus (no box of its own). */
export interface LinkLabel {
  bus: string;
  x: number;
  y: number;
  w: number;
  color: string;
  text: string;
}

/** One row of the text alternative. */
export interface BusEntry {
  bus: string;
  kind: string;
  shape: 'bar' | 'link' | 'stub';
  draft: boolean;
  devices: string[];
  from?: string;
  to?: string;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TopologyGeometry {
  cards: Card[];
  boxes: BusBox[];
  lines: Line[];
  labels: LinkLabel[];
  entries: BusEntry[];
  bounds: Bounds;
}

const cx = (d: Device) => d.diagram.x + CARD_W / 2;
const cy = (d: Device) => d.diagram.y + CARD_H / 2;

/**
 * Transmitter and receiver of a single-transmitter link: port directions, then
 * discrete links, then model order. A port that cannot send is never drawn as
 * the sender, nor one that cannot receive as the receiver.
 */
export function linkEnds(p: Project, bus: Bus): { from?: Device; to?: Device } {
  const attached = devicesOn(p, bus.name);
  const has = (d: Device, test: (e: Endpoint) => boolean) => endpointsOf(p, d).some((e) => e.bus === bus.name && !e.missing && test(e));
  const only = (direction: 'Transmit' | 'Receive') => attached.find((d) => has(d, (e) => directionOf(e) === direction));
  const dl = p.discreteLinks.find((l) => l.bus === bus.name);
  const byId = (id?: string) => attached.find((d) => d.id === id);
  const from = only('Transmit') ?? byId(dl?.from) ?? attached.find((d) => has(d, sends));
  const to = only('Receive') ?? byId(dl?.to) ?? attached.find((d) => d !== from && has(d, receives));
  return { from, to };
}

/** Vertical drop from a device card to a bar, on the card's centre line unless it has another place. */
export function dropPoints(d: Device, bar: { y: number }, x = cx(d)): Point[] {
  return d.diagram.y + CARD_H <= bar.y
    ? [[x, d.diagram.y + CARD_H], [x, bar.y]]
    : [[x, bar.y + BAR_H], [x, d.diagram.y]];
}

/** Between two lines that leave one side of a card. */
export const LINE_STEP = 12;
/** How far from the middle of a card its lines can be, when it is on so many buses. */
export const lineReach = (buses: number) => Math.min(LINE_STEP * Math.ceil(buses / 2), CARD_W / 2 - LINE_STEP) + LINE_STEP;

/**
 * Where the drops of each LRU leave its card, by the name of the bus: beside
 * each other in the order of its ports, one of them in the middle. Works from
 * all buses, so that nothing moves when some are not shown.
 */
function dropPlaces(p: Project): Map<Device, Map<string, number>> {
  const byName = new Map(p.buses.map((b) => [b.name, b]));
  /** Sides whose middle has the line of a link. */
  const linked = new Set<string>();
  const side = (d: Device, above: boolean) => `${d.id}/${above}`;
  for (const { name, diagram: g } of p.buses) {
    if (g.kind !== 'link') continue;
    const ends = devicesOn(p, name);
    for (const d of ends) for (const o of ends) if (o !== d && (g.route === 'over' || Math.abs(o.diagram.x - d.diagram.x) < CARD_W)) linked.add(side(d, g.route === 'over' || o.diagram.y < d.diagram.y));
  }
  const taken = new Map<number, [number, number][]>();
  const isFree = ([[x, top], [, end]]: Point[]) => !taken.get(x)?.some(([a, b]) => top < b && a < end);
  return new Map(p.devices.map((d) => {
    const bars = [...new Set(d.ports.map((port) => port.bus))].flatMap((name) => { const g = byName.get(name)?.diagram; return g?.kind === 'bar' ? [{ name, g }] : []; });
    const place = new Map<string, number>();
    for (const above of [true, false]) {
      const own = bars.filter(({ g }) => (d.diagram.y + CARD_H > g.y) === above);
      const middle = linked.has(side(d, above));
      const n = own.length + Number(middle);
      const step = Math.min(LINE_STEP, (CARD_W - 2 * LINE_STEP) / Math.max(1, n));
      const slots = Array.from({ length: n }, (_, i) => (i - Math.floor((n - 1) / 2)) * step).filter((at) => !middle || at !== 0);
      const at = (by: number) => own.map(({ g }, i) => dropPoints(d, g, cx(d) + slots[i] + by));
      // An LRU above and one under the same bars can stand in one column.
      const lines = at([0, step / 2, -step / 2].find((by) => at(by).every(isFree)) ?? 0);
      lines.forEach(([[x, top], [, end]], i) => { place.set(own[i].name, x); taken.set(x, [...(taken.get(x) ?? []), [top, end]]); });
    }
    return [d, place];
  }));
}

function crossed(p: Project, own: Bus, [[x, top], [, end]]: Point[], shown: (bus: string) => boolean): Pick<Line, 'crosses'> {
  const crosses = p.buses.flatMap(({ name, diagram: g }) => (name !== own.name && shown(name) && g.kind !== 'link' && x > g.x - CROSS_GAP && x < g.x + g.w + CROSS_GAP && g.y >= top && g.y + BAR_H <= end ? [g.y] : []));
  return crosses.length ? { crosses: crosses.sort((a, b) => a - b) } : {};
}

/** Bent arrow: up from the transmitter's top, across, and down onto the receiver's top. */
export function overPoints(from: Device, to: Device): Point[] {
  const routeY = Math.min(from.diagram.y, to.diagram.y) - ROUTE_RISE;
  return [
    [cx(from), from.diagram.y],
    [cx(from), routeY],
    [cx(to), routeY],
    [cx(to), to.diagram.y - ARROW_GAP],
  ];
}

/** Straight arrow between facing edges of two cards. */
export function straightPoints(from: Device, to: Device): Point[] {
  const f = from.diagram, t = to.diagram;
  if (t.x >= f.x + CARD_W) return [[f.x + CARD_W, cy(from)], [t.x - ARROW_GAP, cy(from)]];
  if (t.x + CARD_W <= f.x) return [[f.x, cy(from)], [t.x + CARD_W + ARROW_GAP, cy(from)]];
  if (t.y >= f.y + CARD_H) return [[cx(from), f.y + CARD_H], [cx(from), t.y - ARROW_GAP]];
  return [[cx(from), f.y], [cx(from), t.y + CARD_H + ARROW_GAP]];
}

/** Dashed connector from a stub box to its device, at the box's mid-height when side by side. */
export function stubPoints(box: { x: number; y: number; w: number }, d: Device): Point[] {
  const midY = box.y + BAR_H / 2;
  if (d.diagram.x >= box.x + box.w) return [[box.x + box.w, midY], [d.diagram.x, midY]];
  if (d.diagram.x + CARD_W <= box.x) return [[box.x, midY], [d.diagram.x + CARD_W, midY]];
  const x = cx(d);
  return d.diagram.y >= box.y + BAR_H ? [[x, box.y + BAR_H], [x, d.diagram.y]] : [[x, box.y], [x, d.diagram.y + CARD_H]];
}

export function busSummary(p: Project, bus: Bus): string {
  const n = devicesOn(p, bus.name).length;
  if (bus.diagram.kind === 'stub') return `${bus.protocol} · ${bus.draft ? 'provisional, ' : ''}${plural(n, 'LRU')}`;
  return `${bus.kind} · ${plural(n, 'LRU')} · ${plural(realizationsOn(p, bus.name).length, 'message')}`;
}

export interface TopologyFilter {
  /** Names of the buses to draw. Absent draws them all. */
  buses?: ReadonlySet<string>;
  /** Leave out devices that are on none of the drawn buses. */
  onlyConnected?: boolean;
}

/**
 * The diagram, optionally narrowed to some buses. The canvas keeps the size of
 * the full diagram, so nothing moves when buses are switched on and off.
 */
export function topology(p: Project, filter: TopologyFilter = {}): TopologyGeometry {
  const full = filter.buses || filter.onlyConnected ? topology(p).bounds : undefined;
  const shown = (bus: string) => !filter.buses || filter.buses.has(bus);
  const cards: Card[] = p.devices
    .filter((d) => !filter.onlyConnected || d.ports.some((port) => port.bus !== '' && shown(port.bus)))
    .map((d) => ({ id: d.id, title: d.title, x: d.diagram.x, y: d.diagram.y }));
  const places = dropPlaces(p);
  const boxes: BusBox[] = [];
  const lines: Line[] = [];
  const labels: LinkLabel[] = [];
  const entries: BusEntry[] = [];

  for (const bus of p.buses) {
    if (!shown(bus.name)) continue;
    const attached = devicesOn(p, bus.name);
    const g = bus.diagram;
    const base = { bus: bus.name, color: bus.color };
    const entry: BusEntry = { bus: bus.name, kind: bus.kind, shape: g.kind, draft: !!bus.draft, devices: attached.map((d) => d.id) };
    if (g.kind === 'bar') {
      boxes.push({ ...base, kind: 'bar', x: g.x, y: g.y, w: g.w, fill: bus.fill, summary: busSummary(p, bus) });
      for (const d of attached) {
        const points = dropPoints(d, g, places.get(d)?.get(bus.name));
        lines.push({ ...base, points, ...crossed(p, bus, points, shown), arrow: false, dashed: false, label: dropLabel(d.id, bus.name) });
      }
    } else if (g.kind === 'stub') {
      boxes.push({ ...base, kind: 'stub', x: g.x, y: g.y, w: g.w, fill: bus.fill, summary: busSummary(p, bus) });
      for (const d of attached)
        lines.push({ ...base, points: stubPoints(g, d), arrow: false, dashed: true, label: `${dropLabel(d.id, bus.name)}${bus.draft ? ', provisional link' : ''}` });
    } else {
      const { from, to } = linkEnds(p, bus);
      if (from && to) {
        const pts = g.route === 'over' ? overPoints(from, to) : straightPoints(from, to);
        lines.push({ ...base, points: pts, arrow: true, dashed: false, label: linkLabel(from.id, to.id, bus.name) });
        // One analog output can feed several inputs. Each gets its own arrow.
        if (carriesChannels(bus)) {
          for (const d of attached) {
            if (d === from || d === to) continue;
            lines.push({ ...base, points: g.route === 'over' ? overPoints(from, d) : straightPoints(from, d), arrow: true, dashed: false, label: linkLabel(from.id, d.id, bus.name) });
          }
        }
        entry.from = from.id;
        entry.to = to.id;
        if (g.route === 'over') {
          const midX = (pts[1][0] + pts[2][0]) / 2;
          labels.push({ ...base, x: midX - 120, y: pts[1][1] - LABEL_RISE, w: 240, text: `${bus.name} · ${bus.kind}` });
        } else {
          // Centre on the gap between the cards, not the line shortened for the arrowhead.
          const [[x1, y1], [x2, y2]] = pts;
          const end = x2 > x1 ? x2 + ARROW_GAP : x2 - ARROW_GAP;
          if (y1 === y2) labels.push({ ...base, x: (x1 + end) / 2 - 36, y: y1 - LABEL_RISE, w: 72, text: bus.name });
          else labels.push({ ...base, x: x1 + 8, y: (y1 + y2) / 2 - LABEL_H / 2, w: 72, text: bus.name });
        }
      }
    }
    entries.push(entry);
  }

  return { cards, boxes, lines, labels, entries, bounds: full ?? boundsOf(cards, boxes, lines, labels) };
}

export function boundsOf(cards: Card[], boxes: BusBox[], lines: Line[], labels: LinkLabel[]): Bounds {
  const rects: [number, number, number, number][] = [
    ...cards.map((c): [number, number, number, number] => [c.x, c.y, c.x + CARD_W, c.y + CARD_H]),
    ...boxes.map((b): [number, number, number, number] => [b.x, b.y, b.x + b.w, b.y + BAR_H]),
    ...labels.map((l): [number, number, number, number] => [l.x, l.y, l.x + l.w, l.y + LABEL_H]),
    ...lines.flatMap((l) => l.points.map(([x, y]): [number, number, number, number] => [x, y, x, y])),
  ];
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...rects.map((r) => r[0])) - CANVAS_PAD;
  const y0 = Math.min(...rects.map((r) => r[1])) - CANVAS_PAD;
  const x1 = Math.max(...rects.map((r) => r[2])) + CANVAS_PAD;
  const y1 = Math.max(...rects.map((r) => r[3])) + CANVAS_PAD;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** SVG path data for a polyline. */
export const pathD = (pts: Point[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ');

/** A line on the drawing. It stops short of a bar that it only crosses, on both sides, where a line to that bar touches it. */
export const lineD = ({ points, crosses = [] }: Pick<Line, 'points' | 'crosses'>) => pathD(points.slice(0, 1)) + points.slice(1).map(([x, y], i) => {
  const from = points[i][1];
  const over = crosses.filter((at) => at >= Math.min(from, y) && at + BAR_H <= Math.max(from, y)).sort((a, b) => (y > from ? a - b : b - a));
  return `${over.map((at) => { const ends = [at - CROSS_GAP, at + BAR_H + CROSS_GAP]; const [stop, go] = y > from ? ends : ends.reverse(); return ` L ${x} ${stop} M ${x} ${go}`; }).join('')} L ${x} ${y}`;
}).join('');
