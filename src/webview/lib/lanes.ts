import type { Bus, Device, Project } from '../model/types';
import { isOpen, type Flow } from './flows';
import { messagesAt } from './lookup';
import { carrierBuses, devicesOn, roleOf } from './routing';
import { kindColours } from './busKinds';
import { groupOf, NO_SUBSYSTEM } from './overview';
import type { Target } from './router';
import { linkEnds, type BusEntry } from './topology';

/**
 * The compact drawing of Topology: the LRUs in a column at each side, by
 * subsystem, and between them one upright line for each bus. A level line from
 * an LRU meets the buses it is on. No line can run behind an LRU, because
 * nothing but lines is between the columns. Nothing here is saved.
 */

/** From this many LRUs on, the whole drawing is a compact one too. */
export const LARGE = 21;
export const isLarge = (p: Project) => p.devices.length >= LARGE;
/** Where "Show on Topology" of an LRU leads. In a large project only it and its neighbours are drawn. */
export const onTopology = (p: Project, d: Device): Target => { const id = d.uid ?? d.id; return { device: id, ...(isLarge(p) ? { near: id } : {}) }; };
/** More pairs than this with messages that nothing delivers are only listed below the drawing. */
export const MOST_PAIRS = 8;

/** Which part is drawn. Neither: the whole aircraft. */
export interface Scope {
  /** Subsystem.id, or NO_SUBSYSTEM for the LRUs without one. */
  subsystem?: string;
  /** Device.id */
  near?: string;
}

export interface Part {
  /** Names of the LRUs drawn, in the order of the project. */
  devices: ReadonlySet<string>;
  buses: ReadonlySet<string>;
  /** Those the drawing is about. The others are their neighbours. */
  main?: ReadonlySet<string>;
  /** On the same buses, but nothing goes between them and those the drawing is about. */
  silent: string[];
}

/** For each bus, the LRUs that exchange a message over it with one of `main`, or all on it when no message of theirs is there. */
export function partnersOf(p: Project, flows: Flow[], main: ReadonlySet<string>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const b of p.buses) if (devicesOn(p, b.name).some((d) => main.has(d.id))) out.set(b.name, new Set());
  for (const f of flows) {
    if (!main.has(f.publisher) && !main.has(f.receiver)) continue;
    for (const bus of f.buses) for (const id of [f.publisher, f.receiver]) if (!main.has(id)) out.get(bus)?.add(id);
  }
  const talks = new Set(flows.flatMap((f) => (main.has(f.publisher) || main.has(f.receiver) ? f.buses : [])));
  for (const [bus, with_] of out) if (!talks.has(bus)) for (const d of devicesOn(p, bus)) if (!main.has(d.id)) with_.add(d.id);
  return out;
}

/** What a scope and the buses hidden in it leave to draw. */
export function partOf(p: Project, flows: Flow[], scope: Scope, hidden: ReadonlySet<string>): Part {
  const shown = p.buses.filter((b) => !hidden.has(b.name)).map((b) => b.name);
  const inScope = p.devices.filter((d) => (scope.near !== undefined ? d.id === scope.near : scope.subsystem !== undefined && groupOf(p, d) === scope.subsystem)).map((d) => d.id);
  const all = scope.near !== undefined || scope.subsystem !== undefined ? undefined : p.devices;
  if (all) {
    const buses = new Set(shown);
    // With every bus shown, an LRU on none of them is worth seeing.
    return { devices: new Set(all.filter((d) => !hidden.size || d.ports.some((x) => buses.has(x.bus))).map((d) => d.id)), buses, silent: [] };
  }
  const main = new Set(inScope);
  const partners = partnersOf(p, flows, main);
  const buses = new Set(shown.filter((b) => partners.has(b)));
  const near = new Set([...partners].flatMap(([bus, ids]) => (buses.has(bus) ? [...ids] : [])));
  // A message that nothing delivers yet has two ends as well.
  if (!hidden.size) for (const f of flows) if (isOpen(f) && (main.has(f.publisher) || main.has(f.receiver))) for (const id of [f.publisher, f.receiver]) near.add(id);
  const devices = new Set(p.devices.filter((d) => main.has(d.id) || near.has(d.id)).map((d) => d.id));
  return { devices, buses, main, silent: p.devices.filter((d) => !devices.has(d.id) && d.ports.some((x) => buses.has(x.bus))).map((d) => d.id) };
}

/** What an LRU does on a bus. Neither: it is only wired to it. */
export interface Joint { device: string; bus: string; x: number; y: number; sends: boolean; receives: boolean; side: Side }
export type Side = 'left' | 'right';
export interface Row { id: string; title: string; x: number; y: number; w: number; h: number; side: Side; main: boolean; /** There is room for more than the first letters of what they are, in all of them or in none. */ titled: boolean }
export interface Head { key: string; name: string; subsystem?: string; x: number; y: number; w: number; main: boolean }
export interface Lane { bus: string; kind: string; color: string; draft: boolean; x: number; top: number; bottom: number }
/** The level line of an LRU, from its box to the last bus it is on. */
export interface Wire { device: string; y: number; from: number; to: number }
/** Messages from one LRU to another that nothing delivers, as a line of their own beside the buses. */
export interface Pair { from: string; to: string; flows: Flow[] }
export interface PairLane extends Pair { x: number; top: number; bottom: number; ends: [Joint, Joint] }

export interface LaneGeometry {
  rows: Row[];
  heads: Head[];
  lanes: Lane[];
  joints: Joint[];
  wires: Wire[];
  pairs: PairLane[];
  /** The names of the buses stand level, or at a slant where the lines are close to each other. */
  slant: boolean;
  /** Where the names of the buses end and the lines begin. */
  top: number;
  w: number;
  h: number;
}

/** Slope of the names of the buses. */
export const SLANT = 50;
const PAD = 8;
const EDGE = 26;
const LEAST_STEP = 18;
/** What the lines get before the boxes get room for more than their names. */
const GOOD_STEP = 28;
/** What the box of the longest name needs beside it for a useful part of what it is. */
const TITLE = 110;
const FLAT_STEP = 132;
const MOST_STEP = 190;
/** Boxes and heads stand on a grid, that of the right side half a step lower, so that level lines from both sides never lie on each other. */
const ROW = { small: { h: 26, pitch: 30, head: 30, lower: 15 }, tall: { h: 46, pitch: 56, head: 28, lower: 14 } };
export const LEAST_APART = 14;
/** How far under the level line of an LRU its messages that nothing delivers run. */
const BESIDE = 7;
const kindOf = (b: Bus) => `${b.protocol}${b.draft ? ', provisional' : ''}`;
const textWidth = (chars: number, px: number) => Math.ceil(chars * px * 0.6);

export function pairsOf(flows: Flow[], devices: ReadonlySet<string>): Pair[] {
  const out = new Map<string, Pair>();
  for (const f of flows) {
    if (!isOpen(f) || !devices.has(f.publisher) || !devices.has(f.receiver)) continue;
    const key = JSON.stringify([f.publisher, f.receiver]);
    const here = out.get(key);
    if (here) here.flows.push(f); else out.set(key, { from: f.publisher, to: f.receiver, flows: [f] });
  }
  return [...out.values()];
}

type Duty = { sends: boolean; receives: boolean };
/** Of each LRU, what it does on each bus it is wired to. */
function dutiesOf(p: Project, devices: Device[], buses: Bus[]): Map<string, Map<string, Duty>> {
  const out = new Map(devices.map((d) => {
    const own = new Map<string, Duty>();
    for (const b of buses) if (d.ports.some((x) => x.bus === b.name)) own.set(b.name, { sends: false, receives: false });
    for (const m of messagesAt(p, d.id)) {
      const role = roleOf(p, m.id, d.id);
      for (const bus of carrierBuses(p, m.id, d.id)) { const duty = own.get(bus); if (duty) duty[role === 'P' ? 'sends' : 'receives'] = true; }
    }
    return [d.id, own] as const;
  }));
  // A discrete goes from one LRU to another without a message.
  for (const b of buses) {
    if (!p.discreteLinks.some((l) => l.bus === b.name)) continue;
    const { from, to } = linkEnds(p, b);
    const [a, z] = [from && out.get(from.id)?.get(b.name), to && out.get(to.id)?.get(b.name)];
    if (a) a.sends = true;
    if (z) z.receives = true;
  }
  return out;
}

interface Group { key: string; name: string; subsystem?: string; members: Device[]; main: boolean }

/** The LRUs in two columns: those that mostly send at the left, those that mostly receive at the right. */
function columnsOf(p: Project, devices: Device[], part: Part, net: (d: Device) => number): [Group[], Group[]] {
  const groups: Group[] = [];
  const grouped = p.devices.some((d) => groupOf(p, d) !== NO_SUBSYSTEM);
  for (const main of [true, false]) {
    const own = devices.filter((d) => !!part.main?.has(d.id) === main);
    for (const s of [...p.subsystems, { id: NO_SUBSYSTEM, name: grouped ? 'No subsystem' : 'LRUs' }]) {
      const members = own.filter((d) => groupOf(p, d) === s.id);
      if (members.length) groups.push({ key: `${main} ${s.id}`, name: s.name, ...(grouped ? { subsystem: s.id } : {}), members, main });
    }
  }
  const mean = (g: Group) => g.members.reduce((n, d) => n + net(d), 0) / g.members.length;
  const size = (g: Group) => g.members.length + 1;
  const main = groups.filter((g) => g.main);
  const rest = groups.filter((g) => !g.main).sort((a, b) => mean(b) - mean(a));
  const half = groups.reduce((n, g) => n + size(g), 0) / 2;
  let filled = main.reduce((n, g) => n + size(g), 0);
  const left: Group[] = [];
  const right: Group[] = [];
  for (const g of rest) {
    const over = filled + size(g) - half;
    if (right.length || filled >= half || (over > size(g) / 2 && (filled > 0 || g.members.length < 2))) { right.push(g); continue; }
    // A group too large for one column goes on in the other.
    if (over > size(g) / 2 - 1 && !filled) {
      const cut = Math.ceil(g.members.length / 2);
      const sorted = [...g.members].sort((a, b) => net(b) - net(a));
      left.push({ ...g, members: sorted.slice(0, cut) });
      right.push({ ...g, key: `${g.key} more`, members: sorted.slice(cut) });
    } else left.push(g);
    filled += size(g);
  }
  if (main.length && !right.length) return [main, left];
  // One LRU stands in the middle of its neighbours. A subsystem stands on top.
  const above = part.main?.size === 1 ? Math.floor(left.length / 2) : 0;
  return [[...left.slice(0, above), ...main, ...left.slice(above)], right];
}

/** The buses kind by kind, in the order in which the fewest lines cross. */
function ordered(buses: Bus[], on: (bus: string) => { side: Side; row: number }[]): Bus[] {
  const ends = new Map(buses.map((b) => [b.name, on(b.name)]));
  const last = new Map(buses.map((b) => [b.name, Math.max(0, ...ends.get(b.name)!.map((e) => e.row))]));
  const rightward = (b: Bus) => { const e = ends.get(b.name)!; return e.length ? e.filter((x) => x.side === 'right').length / e.length : 1; };
  const kinds = [...new Set(buses.map((b) => b.protocol))].map((kind) => buses.filter((b) => b.protocol === kind).sort((a, b) => rightward(a) - rightward(b)));
  const mean = (xs: Bus[]) => xs.reduce((n, b) => n + rightward(b), 0) / xs.length;
  kinds.sort((a, b) => mean(a) - mean(b));
  const crossings = (order: Bus[]) => {
    const reach = new Map<string, { side: Side; row: number; at: Set<number>; to: number }>();
    order.forEach((b, i) => ends.get(b.name)!.forEach((e) => {
      const key = `${e.side}${e.row}`;
      const r = reach.get(key) ?? { ...e, at: new Set<number>(), to: e.side === 'left' ? -1 : order.length };
      r.at.add(i);
      r.to = e.side === 'left' ? Math.max(r.to, i) : Math.min(r.to, i);
      reach.set(key, r);
    }));
    let n = 0;
    for (const r of reach.values()) for (let i = r.side === 'left' ? 0 : r.to; i < (r.side === 'left' ? r.to : order.length); i++) if (!r.at.has(i) && last.get(order[i].name)! >= r.row) n++;
    return n;
  };
  let best = crossings(kinds.flat());
  const attempt = (xs: unknown[], i: number) => {
    [xs[i], xs[i + 1]] = [xs[i + 1], xs[i]];
    const now = crossings(kinds.flat());
    if (now < best) { best = now; return true; }
    [xs[i], xs[i + 1]] = [xs[i + 1], xs[i]];
    return false;
  };
  for (let round = 0, better = true; better && round < 12; round++) {
    better = false;
    for (const xs of [kinds, ...kinds] as unknown[][]) for (let i = 0; i + 1 < xs.length; i++) if (attempt(xs, i)) better = true;
  }
  return kinds.flat();
}

/** Without a measured panel, as in a test. */
const USUAL_ROOM = 1180;

export function laneDrawing(p: Project, part: Part, open: Pair[] = [], room = 0): LaneGeometry {
  const width = room || USUAL_ROOM;
  const devices = p.devices.filter((d) => part.devices.has(d.id));
  const buses = p.buses.filter((b) => part.buses.has(b.name) && devices.some((d) => d.ports.some((x) => x.bus === b.name)));
  const duties = dutiesOf(p, devices, buses);
  const net = (d: Device) => [...duties.get(d.id)!.values()].reduce((n, x) => n + Number(x.sends) - Number(x.receives), 0);
  const columns = columnsOf(p, devices, part, net);

  const most = Math.max(...columns.map((c) => c.reduce((n, g) => n + g.members.length, 0)));
  const size = most <= 8 ? ROW.tall : ROW.small;
  const tall = size === ROW.tall;
  const names = Math.max(0, ...devices.map((d) => textWidth(d.id.length, 14)));
  const wanted = Math.max(0, ...devices.map((d) => (tall ? Math.max(textWidth(d.id.length, 14), textWidth(d.title.length, 12)) : textWidth(d.id.length, 14) + 8 + textWidth(d.title.length, 12))));
  const count = buses.length + open.length;
  const right = columns[1].length > 0;
  const sides = right ? 2 : 1;
  // The names always have room. What a box is comes second to the lines between them.
  const free = Math.min(wanted + 20, 240, (width - 2 * PAD - count * GOOD_STEP) / sides - EDGE);
  const titled = tall || free >= Math.min(wanted + 20, names + TITLE);
  const cardW = Math.max(names + 28, 110, titled ? free : 0);

  const between = width - 2 * PAD - sides * (cardW + EDGE);
  const step = Math.max(LEAST_STEP, Math.min(MOST_STEP, between / Math.max(1, count)));
  const slant = step < FLAT_STEP;
  const longest = Math.max(0, ...buses.map((b) => textWidth(b.name.length, 12.5) + 10 + textWidth(kindOf(b).length, 11)), ...(open.length ? [110] : []));
  const top = PAD + (!count ? 0 : slant ? Math.ceil(longest * Math.sin((SLANT * Math.PI) / 180)) + 14 : 44);
  const start = PAD + cardW + EDGE + step / 2;
  // Two or three lines stand in the middle, not at the left.
  const slack = Math.max(0, between - step * count) / 2;
  const laneX = (i: number) => Math.round(start + (right ? slack : 0) + i * step);
  const rightX = Math.max(width - PAD - cardW, Math.round(start + count * step - step / 2 + EDGE));

  const rows: Row[] = [];
  const heads: Head[] = [];
  let h = top;
  columns.forEach((groups, c) => {
    const side: Side = c ? 'right' : 'left';
    const x = c ? rightX : PAD;
    let y = top + (c ? size.lower : 0);
    for (const g of groups) {
      heads.push({ key: g.key, name: g.name, ...(g.subsystem !== undefined ? { subsystem: g.subsystem } : {}), x, y: y + size.head - 24, w: cardW, main: g.main });
      y += size.head;
      for (const d of g.members) { rows.push({ id: d.id, title: d.title, x, y, w: cardW, h: size.h, side, main: g.main, titled }); y += size.pitch; }
    }
    h = Math.max(h, y);
  });
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  const middle = (id: string) => rowOf.get(id)!.y + size.h / 2;

  const order = ordered(buses, (bus) => devices.filter((d) => duties.get(d.id)!.has(bus)).map((d) => ({ side: rowOf.get(d.id)!.side, row: middle(d.id) })));
  const joints: Joint[] = [];
  const colours = kindColours(p.buses);
  const lanes = order.map((b, i): Lane => {
    const x = laneX(i);
    const own = devices.flatMap((d): Joint[] => { const duty = duties.get(d.id)!.get(b.name); return duty ? [{ device: d.id, bus: b.name, x, y: middle(d.id), ...duty, side: rowOf.get(d.id)!.side }] : []; });
    joints.push(...own);
    return { bus: b.name, kind: kindOf(b), color: colours.get(b.protocol)!, draft: !!b.draft, x, top, bottom: Math.max(...own.map((j) => j.y)) };
  });
  const pairs = open.map((pair, i): PairLane => {
    const x = laneX(order.length + i);
    const end = (id: string, sends: boolean): Joint => ({ device: id, bus: '', x, y: middle(id) + BESIDE, sends, receives: !sends, side: rowOf.get(id)!.side });
    const ends: PairLane['ends'] = [end(pair.from, true), end(pair.to, false)];
    return { ...pair, x, top, bottom: Math.max(ends[0].y, ends[1].y), ends };
  });
  const wires = rows.flatMap((r): Wire[] => {
    const at = joints.filter((j) => j.device === r.id).map((j) => j.x);
    return at.length ? [{ device: r.id, y: r.y + r.h / 2, from: r.side === 'left' ? r.x + r.w : r.x, to: r.side === 'left' ? Math.max(...at) : Math.min(...at) }] : [];
  });
  return { rows, heads, lanes, joints, wires, pairs, slant, top, w: right ? rightX + cardW + PAD : Math.max(rightX, laneX(count)), h: h + PAD };
}

/** The buses in words, for a screen reader, with all LRUs on them. */
export const entriesOf = (p: Project, buses: ReadonlySet<string>): BusEntry[] => p.buses.filter((b) => buses.has(b.name)).map((b) => {
  const { from, to } = b.diagram.kind === 'link' ? linkEnds(p, b) : {};
  return { bus: b.name, kind: b.kind, shape: b.diagram.kind, draft: !!b.draft, devices: devicesOn(p, b.name).map((d) => d.id), ...(from && to ? { from: from.id, to: to.id } : {}) };
});

/** What stands out when an LRU, a bus or a message is chosen: these, and what joins them. The rest is faint. */
export interface Lit { devices: ReadonlySet<string>; buses: ReadonlySet<string>; /** Whether the LRU is met on that bus. */ joined: (device: string, bus: string) => boolean }

export function litBy(p: Project, flows: Flow[], chosen: { device?: string; bus?: string; message?: string }): Lit | undefined {
  if (chosen.device !== undefined) {
    const id = chosen.device;
    const partners = partnersOf(p, flows, new Set([id]));
    return { devices: new Set([id, ...[...partners.values()].flatMap((x) => [...x])]), buses: new Set(partners.keys()), joined: (d, bus) => partners.has(bus) && (d === id || partners.get(bus)!.has(d)) };
  }
  if (chosen.bus !== undefined) {
    const { bus } = chosen;
    const on = new Set(devicesOn(p, bus).map((d) => d.id));
    return { devices: on, buses: new Set([bus]), joined: (d, b) => b === bus && on.has(d) };
  }
  if (chosen.message !== undefined) {
    const own = flows.filter((f) => f.message.id === chosen.message);
    if (!own.length) return undefined;
    const met = new Set(own.flatMap((f) => f.buses.flatMap((b) => [JSON.stringify([f.publisher, b]), JSON.stringify([f.receiver, b])])));
    return { devices: new Set(own.flatMap((f) => [f.publisher, f.receiver])), buses: new Set(own.flatMap((f) => f.buses)), joined: (d, b) => met.has(JSON.stringify([d, b])) };
  }
  return undefined;
}
