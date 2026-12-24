import type { Device, Project } from '../model/types';
import type { InstanceDesign } from './instances/types';
import { BAR_H, CARD_H, CARD_W, type Bounds } from './topology';

/**
 * Where Topology draws the LRUs of a redundancy group: side by side, in one
 * frame. Only the drawing moves. What is stored stays, and so does every route:
 * a group is a label, and nobody receives anything because of it.
 */

export interface RedundancyFrame {
  /** "ADC" */
  group: string;
  /** Names of its LRUs, from left to right. */
  members: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 24;
/** Between the cards and the frame, with the name of the group above them. */
export const FRAME_PAD = 12;
export const FRAME_HEAD = 22;
const STEP = 20;

interface Rect { x: number; y: number; w: number; h: number }
const meets = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const cardOf = (d: Device): Rect => ({ ...d.diagram, w: CARD_W, h: CARD_H });
const around = (x: number, y: number, n: number): Rect => ({ x: x - FRAME_PAD, y: y - FRAME_PAD - FRAME_HEAD, w: n * CARD_W + (n - 1) * GAP + 2 * FRAME_PAD, h: CARD_H + 2 * FRAME_PAD + FRAME_HEAD });

/** The project as it is drawn, and a frame for each group of two or more. The same project when there is none. */
export function sideBySide(p: Project, d: InstanceDesign | undefined): { project: Project; frames: RedundancyFrame[] } {
  const labels = new Map(d?.devices.flatMap((x) => (x.redundancy ? [[x.id, x.redundancy.group] as const] : [])));
  const groups = new Map<string, Device[]>();
  for (const x of p.devices) {
    const group = labels.get(x.uid ?? x.id);
    if (group !== undefined) groups.set(group, [...(groups.get(group) ?? []), x]);
  }
  const several = [...groups].filter(([, xs]) => xs.length > 1);
  if (!several.length) return { project: p, frames: [] };

  const moving = new Set(several.flatMap(([, xs]) => xs));
  const taken: Rect[] = [
    ...p.devices.filter((x) => !moving.has(x)).map(cardOf),
    ...p.buses.flatMap((b) => (b.diagram.kind === 'link' ? [] : [{ x: b.diagram.x, y: b.diagram.y, w: b.diagram.w, h: BAR_H }])),
  ];
  const place = new Map<Device, Device['diagram']>();
  const frames = several.map(([group, own]): RedundancyFrame => {
    // Whoever is drawn further left stays there. The sort keeps the order of the project between equals.
    const members = [...own].sort((a, b) => a.diagram.x - b.diagram.x);
    const { x } = members[0].diagram;
    const y = Math.min(...members.map((m) => m.diagram.y));
    let at = around(x, y, members.length);
    // The nearest free row, below before above.
    const lowest = Math.max(y, ...taken.map((r) => r.y + r.h));
    for (let by = 0; taken.some((r) => meets(r, at)); by += STEP) {
      const [below, above] = [around(x, y + by, members.length), around(x, y - by, members.length)];
      const free = [below, above].find((r) => !taken.some((t) => meets(t, r)));
      at = free ?? below;
      if (y + by > lowest + CARD_H + 2 * FRAME_HEAD) break;
    }
    members.forEach((m, i) => place.set(m, { x: at.x + FRAME_PAD + i * (CARD_W + GAP), y: at.y + FRAME_PAD + FRAME_HEAD }));
    taken.push(at);
    return { group, members: members.map((m) => m.id), ...at };
  });

  // A shared bus reaches as far as the LRUs that hang on it.
  const buses = p.buses.map((b) => {
    if (b.diagram.kind !== 'bar') return b;
    const middles = [...place].filter(([m]) => m.ports.some((port) => port.bus === b.name)).map(([, at]) => at.x + CARD_W / 2);
    if (!middles.length) return b;
    const left = Math.min(b.diagram.x, ...middles.map((x) => x - GAP));
    const right = Math.max(b.diagram.x + b.diagram.w, ...middles.map((x) => x + GAP));
    return left === b.diagram.x && right === b.diagram.x + b.diagram.w ? b : { ...b, diagram: { ...b.diagram, x: left, w: right - left } };
  });
  return { project: { ...p, buses, devices: p.devices.map((x) => (place.has(x) ? { ...x, diagram: place.get(x)! } : x)) }, frames };
}

/** The canvas with room for the frames as well. */
export function boundsAround(b: Bounds, frames: RedundancyFrame[]): Bounds {
  if (!frames.length) return b;
  const x = Math.min(b.x, ...frames.map((f) => f.x - FRAME_PAD));
  const y = Math.min(b.y, ...frames.map((f) => f.y - FRAME_PAD));
  return { x, y, w: Math.max(b.x + b.w, ...frames.map((f) => f.x + f.w + FRAME_PAD)) - x, h: Math.max(b.y + b.h, ...frames.map((f) => f.y + f.h + FRAME_PAD)) - y };
}
