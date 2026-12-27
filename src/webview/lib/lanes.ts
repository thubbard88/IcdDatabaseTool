import type { Bus, Device, Project } from '../../core/model/types';
import { isOpen, type Flow } from '../../core/flows';
import { messagesAt } from '../../core/lookup';
import { carrierBuses, devicesOn, isAttached, roleOf } from '../../core/routing';
import { kindColours } from './busKinds';
import { groupOf, NO_SUBSYSTEM } from '../../core/overview';
import type { Target } from '../../core/places';
import { redundancyOf } from './redundancyFrames';
import { linkEnds, type BusEntry } from '../../core/topology';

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
  /** On the same buses and not drawn: over these, nothing goes between them and what the drawing is about. */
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
  return { devices, buses, main, silent: leftOut(p, devices, buses) };
}
const leftOut = (p: Project, devices: ReadonlySet<string>, buses: ReadonlySet<string>) => p.devices.filter((d) => !devices.has(d.id) && d.ports.some((x) => buses.has(x.bus))).map((d) => d.id);

/** The LRUs and buses of one message. */
export function partOfMessage(p: Project, own: Flow[], hidden: ReadonlySet<string>): Part {
  const devices = new Set(own.flatMap((f) => [f.publisher, f.receiver]));
  const buses = new Set(own.flatMap((f) => f.buses).filter((b) => !hidden.has(b)));
  return { devices, buses, silent: leftOut(p, devices, buses) };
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

/** The lines of one kind of bus, which stand together. `at` is where its word is centred, `level` 1 where it has to stand over its neighbour's. */
export interface KindRun { kind: string; color: string; from: number; to: number; y: number; at: number; level: 0 | 1 }

/** Around redundant LRUs that stand below each other. */
export interface Frame { group: string; x: number; y: number; w: number; h: number }

export interface LaneGeometry {
  rows: Row[];
  frames: Frame[];
  heads: Head[];
  lanes: Lane[];
  /** Where the names stand so close that each cannot say its kind, the kind is said once over its lines. */
  kinds: KindRun[];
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
/** Closer than this, a slanted name with its kind lies over the next one. */
const CROWDED = 24;
/** Room between the names and the lines for the kinds, in two levels. */
const KINDS = 30;
/** Boxes and heads stand on a grid, that of the right side half a step lower, so that level lines from both sides never lie on each other. */
const ROW = { small: { h: 26, pitch: 30, head: 30, lower: 15 }, tall: { h: 46, pitch: 56, head: 28, lower: 14 } };
export const LEAST_APART = 14;
/** How far under the level line of an LRU its messages that nothing delivers run. */
const BESIDE = 7;
const kindOf = (b: Bus) => `${b.protocol}${b.draft ? ', provisional' : ''}`;
const textWidth = (chars: number, px: number) => Math.ceil(chars * px * 0.6);
/** The widest that a box gets for the name of its group. */
const MOST_HEAD = 170;
/** How wide a text is when it is broken at the best of its blanks. */
const inTwoLines = (text: string, px: number) => Math.min(textWidth(text.length, px), ...[...text.matchAll(/ /g)].map((m) => textWidth(Math.max(m.index, text.length - m.index - 1), px)));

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
  for (const l of p.discreteLinks) {
    if (!l.discretes.length || !p.devices.some((d) => d.id === l.from && isAttached(d, l.bus))) continue;
    const [a, z] = [out.get(l.from)?.get(l.bus), out.get(l.to)?.get(l.bus)];
    if (a) a.sends = true;
    if (z) z.receives = true;
  }
  return out;
}

interface Group { key: string; name: string; subsystem?: string; members: Device[]; main: boolean }

/** The LRUs of one redundancy group below each other, where the first of them is. */
function together(devices: Device[]): Device[] {
  const first = new Map<string, number>();
  devices.forEach((d, i) => { if (d.redundancy && !first.has(d.redundancy.group)) first.set(d.redundancy.group, i); });
  const at = new Map(devices.map((d, i) => [d, d.redundancy ? first.get(d.redundancy.group)! : i]));
  return [...devices].sort((a, b) => at.get(a)! - at.get(b)!);
}

/** The LRUs in two columns: those that mostly send at the left, those that mostly receive at the right. */
function columnsOf(p: Project, devices: Device[], part: Part, net: (d: Device) => number): [Group[], Group[]] {
  const groups: Group[] = [];
  const grouped = p.devices.some((d) => groupOf(p, d) !== NO_SUBSYSTEM);
  for (const main of [true, false]) {
    const own = devices.filter((d) => !!part.main?.has(d.id) === main);
    for (const s of [...p.subsystems, { id: NO_SUBSYSTEM, name: grouped ? 'No subsystem' : 'LRUs' }]) {
      const members = together(own.filter((d) => groupOf(p, d) === s.id));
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
      const sorted = together([...g.members].sort((a, b) => net(b) - net(a)));
      const half = Math.ceil(sorted.length / 2);
      // Not between two redundant ones, unless all of them are.
      const cuts = sorted.map((_, i) => i).slice(1).filter((i) => !sorted[i].redundancy || sorted[i].redundancy!.group !== sorted[i - 1].redundancy?.group);
      const cut = cuts.length ? cuts.reduce((a, b) => (Math.abs(b - half) < Math.abs(a - half) ? b : a)) : half;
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
  // Of each LRU that is met, the side it stands on, its height, and the buses it is on.
  const met = new Map<string, { left: boolean; row: number; on: Bus[] }>();
  for (const b of buses) for (const { side, row } of ends.get(b.name)!) {
    const own = met.get(`${side}${row}`);
    if (own) own.on.push(b); else met.set(`${side}${row}`, { left: side === 'left', row, on: [b] });
  }
  const at = new Map(buses.map((b) => [b, [...met.values()].filter((r) => r.on.includes(b))]));
  const place = new Map<Bus, number>();
  const settle = () => kinds.flat().forEach((b, i) => place.set(b, i));
  /** The last bus that the level line of an LRU goes to. */
  const reach = (r: { left: boolean; on: Bus[] }) => { let to = place.get(r.on[0])!; for (const b of r.on) { const i = place.get(b)!; if (r.left ? i > to : i < to) to = i; } return to; };
  const crosses = (r: { row: number; on: Bus[] }, b: Bus) => Number(last.get(b.name)! >= r.row && !r.on.includes(b));
  const crossings = () => {
    settle();
    let n = 0;
    for (const r of met.values()) { const to = reach(r); for (const b of buses) if (r.left ? place.get(b)! < to : place.get(b)! > to) n += crosses(r, b); }
    return n;
  };
  /** What it adds to the crossings when two neighbours change places. Only the lines that end at one of them change. */
  const gain = (a: Bus, b: Bus) => {
    let n = 0;
    for (const r of at.get(a)!) if (reach(r) === place.get(a)) n += r.left ? crosses(r, b) : -crosses(r, b);
    for (const r of at.get(b)!) if (reach(r) === place.get(b)) n += r.left ? -crosses(r, a) : crosses(r, a);
    return n;
  };
  const swap = (xs: unknown[], i: number) => { [xs[i], xs[i + 1]] = [xs[i + 1], xs[i]]; };
  let best = crossings();
  for (let round = 0, better = true; better && round < 12; round++) {
    better = false;
    for (let i = 0; i + 1 < kinds.length; i++) {
      swap(kinds, i);
      const now = crossings();
      if (now < best) { best = now; better = true; } else swap(kinds, i);
    }
    settle();
    for (const own of kinds) for (let i = 0; i + 1 < own.length; i++) {
      const [a, b] = [own[i], own[i + 1]];
      const more = gain(a, b);
      if (more >= 0) continue;
      swap(own, i);
      place.set(a, place.get(a)! + 1).set(b, place.get(b)! - 1);
      best += more;
      better = true;
    }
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
  const freeAt = (apart: number) => Math.min(wanted + 20, 240, (width - 2 * PAD - count * apart) / sides - EDGE);
  const useful = Math.min(wanted + 20, names + TITLE);
  // With less room, as beside the Properties panel, the lines stand closer before a box loses what it is.
  const free = freeAt(GOOD_STEP) >= useful || freeAt(LEAST_STEP) < useful ? freeAt(GOOD_STEP) : useful;
  const titled = tall || free >= useful;
  const least = Math.max(names + 28, 110, titled ? free : 0);
  // The names of the groups in two lines, where the lines between the boxes leave room for that.
  const headed = Math.min(MOST_HEAD, Math.max(least, ...columns.flat().map((x) => inTwoLines(x.name, 12))));
  const cardW = Math.max(least, (width - 2 * PAD - sides * (headed + EDGE)) / Math.max(1, count) >= LEAST_STEP ? headed : 0);

  const between = width - 2 * PAD - sides * (cardW + EDGE);
  const step = Math.max(LEAST_STEP, Math.min(MOST_STEP, between / Math.max(1, count)));
  const slant = step < FLAT_STEP;
  const crowded = step < CROWDED && buses.length > 0;
  /** What a name says beside itself. */
  const said = (b: Bus) => (!crowded ? kindOf(b) : b.draft ? 'provisional' : '');
  const longest = Math.max(0, ...buses.map((b) => textWidth(b.name.length, 12.5) + 10 + textWidth(said(b).length, 11)), ...(open.length ? [110] : []));
  const top = PAD + (!count ? 0 : slant ? Math.ceil(longest * Math.sin((SLANT * Math.PI) / 180)) + 14 + (crowded ? KINDS : 0) : 44);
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
  // Neighbours in one column are one frame. What one frame does not hold is said in words below the drawing.
  const several = new Set(redundancyOf(p.devices).filter((x) => x.members.length > 1).map((x) => x.group));
  const groupAt = new Map(devices.map((d) => [d.id, d.redundancy && several.has(d.redundancy.group) ? d.redundancy.group : undefined]));
  const frames: Frame[] = [];
  rows.forEach((r, i) => {
    const group = groupAt.get(r.id);
    const last = rows[i - 1];
    if (group === undefined) return;
    if (last && groupAt.get(last.id) === group && last.x === r.x && r.y - last.y === size.pitch) frames[frames.length - 1].h = r.y + r.h + 2 - frames[frames.length - 1].y;
    else frames.push({ group, x: r.x - 5, y: r.y - 2, w: r.w + 10, h: r.h + 4 });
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
  const kinds: KindRun[] = [];
  if (crowded) {
    const ends = [-Infinity, -Infinity];
    for (let i = 0, j = 0; i < order.length; i = j) {
      const kind = order[i].protocol;
      while (j < order.length && order[j].protocol === kind) j++;
      const [from, to] = [lanes[i].x - 6, lanes[j - 1].x + 6];
      const half = textWidth(kind.length, 11) / 2 + 3;
      const middle = Math.max(half, (from + to) / 2);
      // The lower level if it is free there, else the one that ends first, and no further left than that.
      const level = middle - half >= ends[0] || ends[0] <= ends[1] ? 0 : 1;
      const at = Math.max(middle, ends[level] + half);
      ends[level] = at + half;
      kinds.push({ kind, color: lanes[i].color, from, to, y: top - 6, at, level });
    }
  }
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
  return { rows, frames, heads, lanes, kinds, joints, wires, pairs, slant, top, w: right ? rightX + cardW + PAD : Math.max(rightX, laneX(count)), h: h + PAD };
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
