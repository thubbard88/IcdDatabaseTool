import type { Message, Project } from '../../core/model/types';
import { pathsBetween, withRecordsOf } from './connections';
import { forReading } from './designEdits';
import { evaluateRoute, type RouteStatus } from './interfaces';
import { once } from './once';
import { busesOf, deviceById, list, publishersOf, realizationsOf, subscribersOf } from './routing';
import { ARROW_GAP, CANVAS_PAD, CARD_H, CARD_W, BAR_H, LABEL_H, type Bounds, type Card, type Point, type TopologyGeometry } from './topology';

/**
 * What Routing asks for, set against what the wiring delivers: one flow for
 * each publisher and subscriber of a message. Topology draws wiring, so a role
 * would otherwise leave no trace there until somebody wires it.
 */
export interface Flow {
  message: Message;
  publisher: string;
  receiver: string;
  /** Buses that carry it from this publisher to this subscriber. None: nothing delivers it yet. */
  buses: string[];
}

export const flowsOf = (p: Project): Flow[] =>
  p.messages.flatMap((message) => publishersOf(p, message).flatMap((publisher) => subscribersOf(p, message).map((receiver) => ({
    // Each publisher by itself: another one may well reach the subscriber.
    message, publisher, receiver, buses: busesOf(pathsBetween(p, message.id, [deviceById(p, publisher)!], deviceById(p, receiver)!)),
  }))));

/** By message ID. */
export const flowsWith = once((flows: Flow[]) => {
  const out = new Map<string, Flow[]>();
  for (const f of flows) { const here = out.get(f.message.id); if (here) here.push(f); else out.set(f.message.id, [f]); }
  return out;
});

export const isOpen = (f: Flow) => f.buses.length === 0;

/** Why nothing delivers a flow. Judged for its own publisher: another one may well reach the subscriber. */
export function whyOpen(p: Project, f: Flow): { status: RouteStatus; text: string } {
  // With the records, which say what port and what paths are chosen.
  const alone = withRecordsOf(p, forReading(p, { roles: { ...p.roles, [f.message.id]: { [f.publisher]: 'P', [f.receiver]: 'S' } } }));
  const e = evaluateRoute(alone, f.message.id, f.receiver);
  // Many options may be ruled out. The one that counts is on a bus the message is assigned to, then any pair of ports.
  const on = realizationsOf(p, f.message.id).map((r) => ` on ${r.bus}`);
  const pairs = e.rejected.filter((x) => x.option.includes(` to ${f.receiver} `));
  const ruledOut = pairs.find((x) => on.some((bus) => x.option.includes(bus))) ?? pairs[0] ?? e.rejected[0];
  const text = (e.status === 'Incompatible' ? ruledOut?.reason : [...e.missing, ...e.unknown][0]) ?? 'No interfaces of the two LRUs fit each other.';
  return { status: e.status, text };
}

/** "not delivered to FCC-A", or nothing when every subscriber gets it from this device. */
export function sentNote(flows: Flow[]): string {
  if (!flows.length) return 'no receiver';
  const open = flows.filter(isOpen);
  return !open.length ? '' : open.length === flows.length ? 'not delivered' : `not delivered to ${list(open.map((f) => f.receiver))}`;
}
export function receivedNote(flows: Flow[]): string {
  if (!flows.length) return 'no publisher';
  return flows.every(isOpen) ? 'not delivered' : '';
}

// ---------------------------------------------------------------------------
// Drawing

const FLOW_LABEL_W = 116;
const FLOW_LABEL_H = 22;
/** Keeps flow lines off the centre line of a card, where its wiring is drawn. */
const OFF_CENTRE = 45;

/** All open flows from one device to another, drawn as one line. */
export interface FlowLine {
  from: string;
  to: string;
  flows: Flow[];
  /** Ends and control points of a cubic curve. */
  curve: [Point, Point, Point, Point];
  label: { x: number; y: number; w: number; h: number };
}

/** Along a row the line runs above the cards, or below them when it goes left; between rows it runs from edge to edge. */
function curveOf(a: Card, b: Card): FlowLine['curve'] {
  const [ax, bx] = [a.x + CARD_W / 2, b.x + CARD_W / 2];
  if (Math.abs(a.y - b.y) < CARD_H) {
    const right = bx >= ax;
    const side = right ? -1 : 1;
    const [x0, x1] = right ? [ax + OFF_CENTRE, bx - OFF_CENTRE] : [ax - OFF_CENTRE, bx + OFF_CENTRE];
    const edge = (c: Card) => (right ? c.y : c.y + CARD_H);
    const reach = 45 + 0.14 * Math.abs(x1 - x0);
    return [[x0, edge(a)], [x0, edge(a) + side * reach], [x1, edge(b) + side * reach], [x1, edge(b) + side * ARROW_GAP]];
  }
  const down = b.y > a.y;
  const off = down ? OFF_CENTRE : -OFF_CENTRE;
  const [y0, y1] = down ? [a.y + CARD_H, b.y - ARROW_GAP] : [a.y, b.y + CARD_H + ARROW_GAP];
  const bend = (y1 - y0) * 0.4;
  return [[ax + off, y0], [ax + off, y0 + bend], [bx + off, y1 - bend], [bx + off, y1]];
}

const along = ([a, b, c, d]: FlowLine['curve'], t: number): Point => {
  const u = 1 - t;
  const at = (i: 0 | 1) => u * u * u * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t * t * t * d[i];
  return [at(0), at(1)];
};

interface Rect { x: number; y: number; w: number; h: number }
const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Where a label is tried, along its line: near the middle first. The small steps find the room between two bars. */
const SPOTS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88, ...Array.from({ length: 77 }, (_, i) => 0.12 + i / 100)];

/** One line for each pair of devices with open flows between them, its label where it covers least. */
export function flowLines(g: Pick<TopologyGeometry, 'cards' | 'boxes' | 'labels'>, flows: Flow[]): FlowLine[] {
  const card = new Map(g.cards.map((c) => [c.id, c]));
  const pairs = new Map<string, Flow[]>();
  for (const f of flows) {
    if (!isOpen(f) || !card.has(f.publisher) || !card.has(f.receiver)) continue;
    const key = JSON.stringify([f.publisher, f.receiver]);
    pairs.set(key, [...(pairs.get(key) ?? []), f]);
  }
  const taken: Rect[] = [
    ...g.cards.map((c) => ({ x: c.x, y: c.y, w: CARD_W, h: CARD_H })),
    ...g.boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: BAR_H })),
    ...g.labels.map((l) => ({ x: l.x, y: l.y, w: l.w, h: LABEL_H })),
  ];
  return [...pairs.values()].map((own) => {
    const { publisher: from, receiver: to } = own[0];
    const curve = curveOf(card.get(from)!, card.get(to)!);
    const spots = SPOTS.map((t) => {
      const [x, y] = along(curve, t);
      return { x: x - FLOW_LABEL_W / 2, y: y - FLOW_LABEL_H / 2, w: FLOW_LABEL_W, h: FLOW_LABEL_H };
    });
    const clashes = (r: Rect) => taken.filter((x) => meets(r, x)).length;
    const label = spots.reduce((best, r) => (clashes(r) < clashes(best) ? r : best));
    taken.push(label);
    return { from, to, flows: own, curve, label };
  });
}

export const curveD = ([a, b, c, d]: FlowLine['curve']) => `M ${a.join(' ')} C ${b.join(' ')}, ${c.join(' ')}, ${d.join(' ')}`;

/** The canvas with room for these lines as well. */
export function boundsWith(b: Bounds, lines: FlowLine[]): Bounds {
  if (!lines.length) return b;
  const points = lines.flatMap((l) => [...[0, 0.25, 0.5, 0.75, 1].map((t) => along(l.curve, t)), [l.label.x, l.label.y] as Point, [l.label.x + l.label.w, l.label.y + l.label.h] as Point]);
  const x0 = Math.min(b.x, ...points.map(([x]) => x - CANVAS_PAD));
  const y0 = Math.min(b.y, ...points.map(([, y]) => y - CANVAS_PAD));
  const x1 = Math.max(b.x + b.w, ...points.map(([x]) => x + CANVAS_PAD));
  const y1 = Math.max(b.y + b.h, ...points.map(([, y]) => y + CANVAS_PAD));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
