import { isInner, stateTree, type StateTree } from '../../../core/blocks/chart/tree';
import type { Chart, ChartState, ChartTransition, Project, SoftwareBlock } from '../../../core/model/types';

/**
 * Where the states and transitions of a chart are drawn (issue 447). No React, and nothing here changes the project.
 *
 * A place in `blockPlaces` of a state counts from the left upper corner of the room inside the state around it, so a state
 * that moves takes its substates with it. A state without a place is put in rows, the one of the default transition first,
 * then in the order in which the transitions lead on. No two states of one level lie on each other.
 */

export interface Point { x: number; y: number }
export interface Rect extends Point { w: number; h: number }

const CHAR = 6.6;
export const LABEL_CHAR = 6.3;
const HEAD = 24;
const ROW = 16;
const LEAST_W = 132;
const LEAST_H = 56;
const MOST_ROWS = 6;
const MOST_TEXT = 36;
/** Room inside an outer state: at the left for the dot, above and below for lines. */
const IN_LEFT = 44;
const IN_TOP = 24;
const IN_RIGHT = 32;
const IN_BOTTOM = 28;
/** More where lines run between the outer state and one inside it, for their words. */
const IN_BOTTOM_LINES = 60;
const GAP_Y = 72;
const LEAST_GAP_X = 110;
const MOST_GAP_X = 240;
/** The room that a state keeps to its neighbour when it is pushed off it: for an arrowhead, a number and words. */
const APART = 48;
const FAR = 100_000;

export const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);

export interface DrawnState extends Rect {
  id: string;
  state: ChartState;
  /** How many states are around it. */
  depth: number;
  /** The ID of the state that it is drawn inside. */
  inside?: string;
  /** It has substates. */
  outer: boolean;
  name: string;
  /** Its actions, as rows. */
  rows: string[];
}

export type Sort = 'leaves' | 'self' | 'inner' | 'to outer';

export interface DrawnTransition {
  id: string;
  t: ChartTransition;
  sort: Sort;
  /** The SVG path, and its two ends. */
  d: string;
  from: Point;
  to: Point;
  /** The number at its start, where there are more than one of its sort. */
  order?: number;
  orderAt: Point;
  /** What stands on the line, and where its middle is. */
  text: string;
  labelAt: Point;
}

export interface DrawnDot { container?: string; at: Point; to: Point }

export interface ChartDrawing {
  states: DrawnState[];
  transitions: DrawnTransition[];
  dots: DrawnDot[];
  /** Where each state is, as it would be stored. */
  places: Record<string, Point>;
  /** What the drawing cannot show as it is, in words. */
  leftOut: string[];
  bounds: Rect;
}

/** "mode = Mode::Standby". */
export const actionText = (block: SoftwareBlock, a: { port: string; value: string }) =>
  `${block.ports.find((x) => x.id === a.port)?.name ?? 'a port that is gone'} = ${a.value}`;

function rowsOf(block: SoftwareBlock, s: ChartState): string[] {
  const all = (['entry', 'during', 'exit'] as const).flatMap((when) => (s[when] ?? []).map((a) => `${when}: ${actionText(block, a)}`).sort());
  const shown = all.length > MOST_ROWS ? [...all.slice(0, MOST_ROWS - 1), `and ${all.length - MOST_ROWS + 1} more`] : all;
  return shown.map((x) => short(x, MOST_TEXT));
}

/** Without a condition it is taken whenever it is looked at (R9). */
export const alwaysTrue = (t: Pick<ChartTransition, 'condition'>) => !t.condition?.trim();

/** The words on a transition: its condition as typed, in [ ]. One without a condition says so, as an arrow without words looks unfinished. */
export function transitionText(t: ChartTransition, sort: Sort): string {
  const condition = alwaysTrue(t) ? 'always true' : `[${short(t.condition!.trim().replace(/\s+/g, ' '), 32)}]`;
  return sort === 'inner' ? `inner ${condition}` : condition;
}

export function sortOf(tree: StateTree, t: { from: string; to: string }): Sort {
  if (t.from === t.to) return 'self';
  if (isInner(tree, t)) return 'inner';
  return tree.holds(t.to, t.from) ? 'to outer' : 'leaves';
}

const overlaps = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), Math.max(low, high));

/** Where the way from a point inside a box to one outside it crosses its edge. */
function edgeOf(r: Rect, inside: Point, towards: Point): Point {
  const [dx, dy] = [towards.x - inside.x, towards.y - inside.y];
  const tx = dx > 0 ? (r.x + r.w - inside.x) / dx : dx < 0 ? (r.x - inside.x) / dx : Infinity;
  const ty = dy > 0 ? (r.y + r.h - inside.y) / dy : dy < 0 ? (r.y - inside.y) / dy : Infinity;
  const t = Math.min(tx, ty);
  return Number.isFinite(t) ? { x: inside.x + dx * t, y: inside.y + dy * t } : inside;
}

/** Where a line is looked at for states in its way: close to its ends too. */
const ALONG = [0.01, 0.03, ...Array.from({ length: 19 }, (_, i) => 0.05 * (i + 1)), 0.97, 0.99];

/** One number for a cell of a grid. Two far apart can share it, which costs a little time and changes nothing. */
const cellOf = (x: number, y: number) => x * 1_000_003 + y;

/** What is drawn already, in cells, so that only what is near is looked at. Each has a weight: how bad it is to cover it. */
class Drawn {
  private readonly cells = new Map<number, { r: Rect; weight: number; of?: string }[]>();
  private each(r: Rect, f: (key: number) => void) {
    for (let x = Math.floor(r.x / 64); x <= Math.floor((r.x + r.w) / 64); x++) for (let y = Math.floor(r.y / 64); y <= Math.floor((r.y + r.h) / 64); y++) f(cellOf(x, y));
  }

  add(r: Rect, weight: number, of?: string) {
    const entry = { r, weight, of };
    this.each(r, (key) => { const cell = this.cells.get(key); if (cell) cell.push(entry); else this.cells.set(key, [entry]); });
  }

  /** What would be covered, without what belongs to `own`. */
  cost(r: Rect, own?: string): number {
    const hit = new Set<{ weight: number }>();
    this.each(r, (key) => { for (const x of this.cells.get(key) ?? []) if ((own === undefined || x.of !== own) && overlaps(r, x.r, 0)) hit.add(x); });
    return [...hit].reduce((sum, x) => sum + x.weight, 0);
  }
}

/** The lines so far, by points close to each other. */
class Lines {
  private readonly cells = new Map<number, Point[]>();
  /** The cells with a point in them or beside them. */
  private readonly near = new Set<number>();
  add(on: (u: number) => Point, length: number) {
    const n = Math.min(500, Math.ceil(length / 4));
    for (let i = 0; i <= n; i++) {
      const q = on(i / n);
      const key = cellOf(Math.floor(q.x / 8), Math.floor(q.y / 8));
      const cell = this.cells.get(key);
      if (cell) { cell.push(q); continue; }
      this.cells.set(key, [q]);
      for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) this.near.add(cellOf(Math.floor(q.x / 8) + dx, Math.floor(q.y / 8) + dy));
    }
  }

  /** How far this one runs on another one or right beside it, in steps of 10. A mere crossing does not count. */
  on(way: (u: number) => Point, length: number): number {
    const n = Math.min(200, Math.ceil(length / 10));
    let hits = 0;
    for (let i = 1; i < n; i++) {
      const q = way(i / n);
      const [cx, cy] = [Math.floor(q.x / 8), Math.floor(q.y / 8)];
      if (!this.near.has(cellOf(cx, cy))) continue;
      let near = false;
      for (let x = cx - 1; x <= cx + 1 && !near; x++) for (let y = cy - 1; y <= cy + 1 && !near; y++) near = !!this.cells.get(cellOf(x, y))?.some((o) => (o.x - q.x) ** 2 + (o.y - q.y) ** 2 < 49);
      if (near) hits++;
    }
    return Math.max(0, hits - 2);
  }
}

const around = (q: Point, half: number): Rect => ({ x: q.x - half, y: q.y - half, w: 2 * half, h: 2 * half });

/** On a curve with one control point. */
const onCurve = (a: Point, c: Point, b: Point, t: number): Point => ({
  x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
});

/** On a line of straight parts. */
function alongLines(points: Point[]): (u: number) => Point {
  const parts = points.slice(1).map((b, i) => ({ a: points[i], b, length: Math.hypot(b.x - points[i].x, b.y - points[i].y) }));
  const all = parts.reduce((sum, x) => sum + x.length, 0);
  return (u) => {
    let rest = u * all;
    for (const { a, b, length } of parts) {
      if (rest <= length) { const f = length ? rest / length : 0; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; }
      rest -= length;
    }
    return points.at(-1)!;
  };
}

/** The states by ID, each once, and for each the state that it is drawn in: none where that one is gone or inside it. */
function levels(states: ChartState[]) {
  const byId = new Map<string, ChartState>();
  for (const s of states) if (!byId.has(s.id)) byId.set(s.id, s);
  const inside = new Map<string, string | undefined>();
  for (const s of byId.values()) {
    const seen = new Set<string>([s.id]);
    let at = s.outer;
    while (at !== undefined && byId.has(at) && !seen.has(at)) { seen.add(at); at = byId.get(at)!.outer; }
    const circle = at === s.id;
    inside.set(s.id, s.outer !== undefined && byId.has(s.outer) && !circle ? s.outer : undefined);
  }
  return { byId, inside };
}

/** The states of one level in the order in which they are arranged. The same for the same chart. */
function flow(children: ChartState[], start: string | undefined, transitions: ChartTransition[], under: (id: string) => string | undefined): ChartState[] {
  const byName = [...children].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
  const byId = new Map(children.map((s) => [s.id, s]));
  const next = new Map<string, { to: string; key: string }[]>();
  for (const t of transitions) {
    const [from, to] = [under(t.from), under(t.to)];
    if (from !== undefined && to !== undefined && from !== to) next.set(from, [...(next.get(from) ?? []), { to, key: `${1000 + t.order} ${t.id}` }]);
  }
  const done = new Set<string>();
  const out: ChartState[] = [];
  for (const first of [...(start !== undefined && byId.has(start) ? [byId.get(start)!] : []), ...byName]) {
    const queue = [first.id];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      if (done.has(id)) continue;
      done.add(id);
      out.push(byId.get(id)!);
      queue.push(...(next.get(id) ?? []).sort((a, b) => (a.key < b.key ? -1 : 1)).map((x) => x.to));
    }
  }
  return out;
}

/** Where the states are. `moved`: states that give way where they lie on another one, as one that a person just set down. */
function placeStates(p: Project, block: SoftwareBlock, given?: Record<string, Point>, moved: ReadonlySet<string> = new Set()) {
  const chart: Chart = block.chart ?? { states: [], transitions: [] };
  const stored = given ?? p.blockPlaces?.find((x) => x.id === block.id)?.at ?? {};
  const { byId, inside } = levels(chart.states);
  const children = new Map<string | undefined, ChartState[]>();
  for (const s of byId.values()) children.set(inside.get(s.id), [...(children.get(inside.get(s.id)) ?? []), s]);
  const tree = stateTree({ ...chart, ports: [] });
  const transitions = [...new Map(chart.transitions.map((t) => [t.id, t])).values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  const drawable = transitions.filter((t) => byId.has(t.from) && byId.has(t.to));

  /** The state around, and so on, of each state. */
  const chain = (id: string): string[] => {
    const out = [id];
    for (let at = inside.get(id); at !== undefined && !out.includes(at); at = inside.get(at)) out.push(at);
    return out;
  };
  /** As it is drawn: two states inside each other in a circle stand side by side. */
  const sortAt = (t: ChartTransition): Sort => (t.from === t.to ? 'self' : chain(t.to).includes(t.from) ? 'inner' : chain(t.from).includes(t.to) ? 'to outer' : 'leaves');
  const labelWidth = (t: ChartTransition) => transitionText(t, sortAt(t)).length * LABEL_CHAR;

  /** What a loop at the right of a state needs, with its words. */
  const loopRoom = new Map<string, number>();
  for (const t of drawable) if (t.from === t.to) loopRoom.set(t.from, Math.max(loopRoom.get(t.from) ?? 0, labelWidth(t) + 48));

  interface Sized { w: number; h: number; head: number; rows: string[]; at: Map<string, Point> }
  const sized = new Map<string | undefined, Sized>();
  const size = (id: string | undefined): Sized => {
    const s = id === undefined ? undefined : byId.get(id)!;
    const rows = s ? rowsOf(block, s) : [];
    const head = HEAD + rows.length * ROW;
    const own = children.get(id) ?? [];
    for (const c of own) sized.set(c.id, size(c.id));
    const text = s ? Math.max(short(s.name, MOST_TEXT).length * (CHAR + 1), ...rows.map((r) => r.length * CHAR)) + 24 : 0;
    if (!own.length) return { w: Math.max(LEAST_W, text), h: Math.max(LEAST_H, head + 10), head, rows, at: new Map() };

    // Which state of this level holds an end of a transition.
    const under = (end: string) => { const way = chain(end); const i = id === undefined ? way.length : way.indexOf(id); return i > 0 ? way[i - 1] : undefined; };
    const between = drawable.filter((t) => { const [a, b] = [under(t.from), under(t.to)]; return a !== undefined && b !== undefined && a !== b; });
    const gapX = clamp(between.reduce((most, t) => Math.max(most, labelWidth(t) + 48), Math.max(0, ...own.map((c) => loopRoom.get(c.id) ?? 0))), LEAST_GAP_X, MOST_GAP_X);

    const order = flow(own, id === undefined ? chart.start : s!.start, drawable, under);
    const at = new Map<string, Point>();
    const taken: Rect[] = [];
    const inRange = (v: number) => (Number.isFinite(v) ? clamp(v, id === undefined ? -FAR : 0, FAR) : 0);
    const put = (c: ChartState, want: Point) => {
      const r = { x: inRange(want.x), y: inRange(want.y), w: sized.get(c.id)!.w, h: sized.get(c.id)!.h };
      for (let hit = taken.find((x) => overlaps(r, x, APART)); hit; hit = taken.find((x) => overlaps(r, x, APART))) r.y = hit.y + hit.h + APART;
      taken.push(r);
      at.set(c.id, { x: r.x, y: r.y });
    };
    const placed = order.filter((c) => Object.hasOwn(stored, c.id))
      .sort((a, b) => Number(moved.has(a.id)) - Number(moved.has(b.id)) || stored[a.id].y - stored[b.id].y || stored[a.id].x - stored[b.id].x || (a.id < b.id ? -1 : 1));
    for (const c of placed) put(c, stored[c.id]);

    const free = order.filter((c) => !Object.hasOwn(stored, c.id));
    const columns = Math.min(3, Math.ceil(Math.sqrt(free.length)));
    const widths = Array.from({ length: columns }, (_, i) => free.filter((_c, n) => n % columns === i).reduce((most, c) => Math.max(most, sized.get(c.id)!.w), 0));
    let y = taken.length ? Math.max(...taken.map((r) => r.y + r.h)) + GAP_Y : 0;
    for (let row = 0; row * columns < free.length; row++) {
      const here = free.slice(row * columns, (row + 1) * columns);
      here.forEach((c, i) => put(c, { x: widths.slice(0, i).reduce((a, w) => a + w + gapX, 0), y }));
      y += Math.max(...here.map((c) => sized.get(c.id)!.h)) + GAP_Y;
    }

    // Room at the right for the words of the lines between this state and one inside it.
    const own2 = id === undefined ? [] : drawable.filter((t) => (t.from === id && chain(t.to).includes(id)) || (t.to === id && chain(t.from).includes(id)));
    const right = own2.length ? clamp(own2.reduce((most, t) => Math.max(most, labelWidth(t) + 40), 0), IN_RIGHT, MOST_GAP_X) : IN_RIGHT;
    return {
      w: Math.max(LEAST_W, text, IN_LEFT + Math.max(...taken.map((r) => r.x + r.w)) + right, ...own.map((c) => IN_LEFT + at.get(c.id)!.x + sized.get(c.id)!.w + (loopRoom.get(c.id) ?? 0))),
      h: head + IN_TOP + Math.max(...taken.map((r) => r.y + r.h)) + (own2.length ? IN_BOTTOM_LINES : IN_BOTTOM),
      head, rows, at,
    };
  };
  sized.set(undefined, size(undefined));

  const states: DrawnState[] = [];
  const places: Record<string, Point> = {};
  const add = (container: string | undefined, origin: Point, depth: number) => {
    for (const c of children.get(container) ?? []) {
      const rel = sized.get(container)!.at.get(c.id)!;
      const { w, h, rows, head } = sized.get(c.id)!;
      places[c.id] = rel;
      const x = origin.x + rel.x;
      const y = origin.y + rel.y;
      states.push({ id: c.id, state: c, depth, ...(container !== undefined && { inside: container }), outer: !!children.get(c.id)?.length, name: short(c.name, MOST_TEXT), rows, x, y, w, h });
      add(c.id, { x: x + IN_LEFT, y: y + head + IN_TOP }, depth + 1);
    }
  };
  add(undefined, { x: 0, y: 0 }, 0);
  return { chart, byId, inside, tree, transitions, drawable, chain, sortAt, states, places };
}

/** Only the places, without the lines, which take longer. */
export const chartPlaces = (...of: Parameters<typeof placeStates>) => placeStates(...of).places;

/** `marked`: the transitions with a finding, which is said below their words and needs room there. */
export function drawChart(p: Project, block: SoftwareBlock, marked: ReadonlySet<string> = new Set()): ChartDrawing {
  const { chart, byId, inside, tree, transitions, drawable, chain, sortAt, states, places } = placeStates(p, block);
  const box = new Map(states.map((s) => [s.id, s]));

  const dots: DrawnDot[] = [];
  for (const container of [undefined, ...states.map((s) => s.id)]) {
    const start = container === undefined ? chart.start : byId.get(container)!.start;
    const to = start === undefined ? undefined : box.get(start);
    // One that leads elsewhere is a finding, and is not drawn as if it led here.
    if (to && byId.get(to.id)!.outer === container) {
      const y = to.y + Math.min(18, to.h / 2);
      dots.push({ ...(container !== undefined && { container }), at: { x: to.x - 26, y: y - 10 }, to: { x: to.x, y } });
    }
  }

  const leftOut: string[] = [];
  const nameOf = (id: string) => byId.get(id)?.name ?? 'a state that is gone';
  for (const t of transitions) if (!byId.has(t.from) || !byId.has(t.to)) leftOut.push(`The transition from ${nameOf(t.from)} to ${nameOf(t.to)} is not drawn: one of its states is gone.`);
  for (const s of byId.values()) if (s.outer !== undefined && inside.get(s.id) === undefined) leftOut.push(`State ${s.name} is drawn at the top level: the state around it is gone, or they are inside each other.`);
  if (byId.size < chart.states.length) leftOut.push('Two states have the same ID. Only one of them is drawn.');

  // Two lines between the same two states run beside each other.
  const pair = (t: ChartTransition) => [t.from, t.to].sort().join(' ');
  const many = new Map<string, number>();
  for (const t of drawable) many.set(pair(t), (many.get(pair(t)) ?? 0) + 1);
  const nth = new Map<string, number>();
  const sorts = new Map<string, number>();
  const sortKey = (t: ChartTransition) => `${t.from} ${isInner(tree, t)}`;
  for (const t of transitions) sorts.set(sortKey(t), (sorts.get(sortKey(t)) ?? 0) + 1);

  const out: DrawnTransition[] = [];
  const lines = new Lines();
  /** In a very large chart, where no way is free, the search ends, so that a drag stays quick. */
  let tries = 1000;
  /** The way of each line, from 0 at its start to 1, where its words can stand, and how long it is. */
  const ways: { on: (u: number) => Point; words?: (u: number) => Point; length: number }[] = [];
  // A loop has its one place, so the others keep clear of it.
  for (const t of [...drawable].sort((t1, t2) => Number(t2.from === t2.to) - Number(t1.from === t1.to))) {
    const a = box.get(t.from)!;
    const b = box.get(t.to)!;
    const sort = sortAt(t);
    const k = nth.get(pair(t)) ?? 0;
    nth.set(pair(t), k + 1);
    /** Beside the others of the pair: closer together where a state is too small for all, so that no two lie on each other. */
    const beside = (room: number) => (k - (many.get(pair(t))! - 1) / 2) * Math.min(26, (2 * room) / Math.max(1, many.get(pair(t))! - 1));
    let from: Point;
    let to: Point;
    let bend: Point;
    let d: string;
    let on: (u: number) => Point;
    let words: ((u: number) => Point) | undefined;
    if (sort === 'self') {
      // Each at a corner of its own, so that its words stand at it: right above, right below, left below. The dot has the fourth.
      const [right, below, ring] = [k % 3 < 2, k % 3 > 0, Math.floor(k / 3)];
      const [sx, sy] = [right ? 1 : -1, below ? 1 : -1];
      const corner = { x: right ? a.x + a.w : a.x, y: below ? a.y + a.h : a.y };
      const up = 20 + ring * 14;
      const start = corner.x - sx * Math.min(40 + ring * 20, a.w / 2 - 6);
      const end = corner.y - sy * Math.min(20 + ring * 10, a.h / 2 - 5);
      const points = [{ x: start, y: corner.y }, { x: start, y: corner.y + sy * up }, { x: corner.x + sx * up, y: corner.y + sy * up }, { x: corner.x + sx * up, y: end }, { x: corner.x, y: end }];
      [from, to] = [points[0], points[4]];
      d = `M ${points.map((q) => `${q.x} ${q.y}`).join(' L ')}`;
      on = alongLines(points);
      const most = 20 + Math.floor((many.get(pair(t))! - 1) / 3) * 14;
      const at = corner.x + sx * (most + 6 + (transitionText(t, sort).length * LABEL_CHAR + 10) / 2);
      words = (u) => ({ x: at, y: corner.y + sy * (10 + ring * 20) + 30 * (u - 0.5) });
    } else {
      if (sort === 'inner' || sort === 'to outer') {
        const [big, small] = sort === 'inner' ? [a, b] : [b, a];
        const c = centre(small);
        // The nearest edge of the outer state, without another state on the way. The side of the dot and the top, where the name is, come last.
        const way = chain(small.id);
        const sides = [
          { far: big.x + big.w - small.x - small.w, outer: { x: big.x + big.w, y: 0 }, inner: { x: small.x + small.w, y: 0 }, across: true },
          { far: big.y + big.h - small.y - small.h + 40, outer: { x: 0, y: big.y + big.h }, inner: { x: 0, y: small.y + small.h }, across: false },
          { far: small.x - big.x + 80, outer: { x: big.x, y: 0 }, inner: { x: small.x, y: 0 }, across: true },
          { far: small.y - big.y + 300, outer: { x: 0, y: big.y }, inner: { x: 0, y: small.y }, across: false },
        ].flatMap((side) => [0, 13, -13, 26, -26, 39, -39].map((move) => ({ ...side, move }))).map((side) => {
          const along = side.across ? clamp(c.y + beside(small.h / 2 - 6) + side.move, small.y + 6, small.y + small.h - 6) : clamp(c.x + beside(small.w / 2 - 10) + side.move, small.x + 10, small.x + small.w - 10);
          const [near, far] = side.across ? [side.inner.x, side.outer.x] : [side.inner.y, side.outer.y];
          const line = { x: side.across ? Math.min(near, far) : along, y: side.across ? along : Math.min(near, far), w: side.across ? Math.abs(far - near) : 0, h: side.across ? 0 : Math.abs(far - near) };
          const through = states.filter((s) => s.depth > big.depth && !way.includes(s.id) && !chain(s.id).includes(small.id) && overlaps(line, s, 0)).length;
          const shared = lines.on((u) => ({ x: line.x + line.w * u, y: line.y + line.h * u }), Math.max(line.w, line.h));
          return { ...side, along, far: side.far + through * 10_000 + shared * 300 + Math.abs(side.move) };
        }).sort((p1, p2) => p1.far - p2.far)[0];
        const along = sides.along;
        const edge = (q: Point): Point => (sides.across ? { x: q.x, y: along } : { x: along, y: q.y });
        [from, to] = sort === 'inner' ? [edge(sides.outer), edge(sides.inner)] : [edge(sides.inner), edge(sides.outer)];
        bend = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      } else {
        // From the same side whichever way the line goes, so that there and back lie beside each other.
        const [first, second] = t.from < t.to ? [a, b] : [b, a];
        const [c1, c2] = [centre(first), centre(second)];
        const length = Math.hypot(c2.x - c1.x, c2.y - c1.y) || 1;
        const n = { x: -(c2.y - c1.y) / length, y: (c2.x - c1.x) / length };
        const half = (w: number, size: number) => (Math.abs(w) < 1e-9 ? Infinity : (size / 2 - 6) / Math.abs(w));
        const room = Math.min(half(n.x, a.w), half(n.x, b.w), half(n.y, a.h), half(n.y, b.h));
        const mine = new Set([...chain(a.id), ...chain(b.id)]);
        const others = states.filter((s) => !mine.has(s.id) && !chain(s.id).includes(a.id) && !chain(s.id).includes(b.id));
        // A curve must not run through its own two states either: it would seem to start inside.
        const inTheWay = [a, b, ...others];
        const curve = (side: number, move: number) => {
          const shift = clamp(beside(room) + move, -room, room);
          const start = { x: clamp(centre(a).x + n.x * shift, a.x + 6, a.x + a.w - 6), y: clamp(centre(a).y + n.y * shift, a.y + 6, a.y + a.h - 6) };
          const end = { x: clamp(centre(b).x + n.x * shift, b.x + 6, b.x + b.w - 6), y: clamp(centre(b).y + n.y * shift, b.y + 6, b.y + b.h - 6) };
          const c = { x: (start.x + end.x) / 2 + n.x * side, y: (start.y + end.y) / 2 + n.y * side };
          const p1 = edgeOf(a, start, c);
          const p2 = edgeOf(b, end, c);
          const mid = { x: (p1.x + p2.x) / 2 + n.x * side, y: (p1.y + p2.y) / 2 + n.y * side };
          let hits = 0;
          for (const u of ALONG) { const q = onCurve(p1, mid, p2, u); if (inTheWay.some((s) => q.x > s.x + 0.01 && q.x < s.x + s.w - 0.01 && q.y > s.y + 0.01 && q.y < s.y + s.h - 0.01)) hits++; }
          const shared = lines.on((u) => onCurve(p1, mid, p2, u), Math.hypot(mid.x - p1.x, mid.y - p1.y) + Math.hypot(p2.x - mid.x, p2.y - mid.y));
          return { p1, p2, mid, side, hits, bad: hits * 3 + shared };
        };
        // Straight, where no state is in the way and no other line, such as one to a state inside the same target.
        let best = curve(0, 0);
        const better = (side: number, move: number) => { if (tries-- > 0) { const next = curve(side, move); if (next.bad < best.bad) best = next; } };
        for (const side of [60, -60, 120, -120, 200, -200]) if (best.hits) better(side, 0);
        for (const move of [13, -13, 26, -26]) if (best.bad) better(best.side, move);
        for (const side of [40, -40, 80, -80]) if (best.bad) better(side, 0);
        [from, to, bend] = [best.p1, best.p2, best.mid];
      }
      d = `M ${from.x} ${from.y} Q ${bend.x} ${bend.y} ${to.x} ${to.y}`;
      const [p1, c, p2] = [from, bend, to];
      on = (u) => onCurve(p1, c, p2, u);
    }
    const duplicate = drawable.some((x) => x !== t && sortKey(x) === sortKey(t) && x.order === t.order);
    out.push({
      id: t.id, t, sort, d, from, to, orderAt: on(0.5), text: transitionText(t, sort), labelAt: (words ?? on)(0.5),
      ...((sorts.get(sortKey(t))! > 1 || duplicate) && { order: t.order }),
    });
    const length = Math.max(1, sort === 'self' ? 2 * (Math.abs(to.x - from.x) + Math.abs(to.y - from.y)) + 40 : Math.hypot(bend!.x - from.x, bend!.y - from.y) + Math.hypot(to.x - bend!.x, to.y - bend!.y));
    ways.push({ on, words, length });
    lines.add(on, length);
  }

  // Numbers and words are set when all lines are known: each where it covers the least, and the numbers near the start of their line.
  const drawn = new Drawn();
  const labels: Rect[] = [];
  for (const s of states) {
    if (!s.outer) { drawn.add(s, 20); continue; }
    drawn.add({ x: s.x, y: s.y, w: s.w, h: HEAD + s.rows.length * ROW }, 20);
    for (const edge of [{ x: s.x - 1, y: s.y, w: 2, h: s.h }, { x: s.x + s.w - 1, y: s.y, w: 2, h: s.h }, { x: s.x, y: s.y + s.h - 1, w: s.w, h: 2 }]) drawn.add(edge, 20);
  }
  for (const x of dots) { drawn.add(around(x.at, 6), 20); drawn.add(around({ x: x.to.x - 6, y: x.to.y }, 6), 20); }
  for (const [i, x] of out.entries()) {
    const { on, length } = ways[i];
    drawn.add(around(on(1 - Math.min(0.5, 4 / length)), 7), 20);
    const points = Math.min(200, Math.ceil(length / 10));
    for (let u = 0; u <= points; u++) drawn.add(around(on(u / points), 1), 4, x.id);
  }
  for (const [i, x] of out.entries()) {
    if (x.order === undefined) continue;
    const { on, length } = ways[i];
    let least = Infinity;
    // At the very start it would hide the edge, so the first place is a little away. Seldom further on, and never on its own arrowhead.
    for (let far = Math.min(13, length / 2); far <= Math.max(13, Math.min(length - 20, 120)) && least >= 2; far += 4) {
      const q = on(far / length);
      const cost = drawn.cost(around(q, 8), x.id) + far / 100;
      if (cost < least) { least = cost; x.orderAt = q; }
    }
    drawn.add(around(x.orderAt, 8), 40);
    labels.push(around(x.orderAt, 8));
  }
  /** The innermost state around a point. Words in another one than their line would say that the transition is in there. */
  const outers = states.filter((s) => s.outer);
  const roomAt = (q: Point) => outers.filter((s) => q.x > s.x && q.x < s.x + s.w && q.y > s.y && q.y < s.y + s.h).sort((s1, s2) => s2.depth - s1.depth)[0]?.id;
  for (const [i, x] of out.entries()) {
    const { on, words } = ways[i];
    const w = x.text.length * LABEL_CHAR + 10;
    const at = (q: Point): Rect => ({ x: q.x - w / 2, y: q.y - 9, w, h: marked.has(x.id) ? 35 : 18 });
    let least = Infinity;
    search: for (const dy of [0, -14, 14, -28, 28]) {
      for (const u of [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8, 0.14, 0.86]) {
        // Beside the line: where the line goes up or down, at its side.
        const line = (words ?? on)(u);
        const room = roomAt(line);
        for (const dx of dy === 0 && !words ? [0, w / 2 + 4, -w / 2 - 4] : [0]) {
          const q = { x: line.x + dx, y: line.y + dy };
          // Words that do not lie on their line are harder to give to it.
          const cost = drawn.cost(at(q), x.id) + (dx ? 0.7 : 0) + Math.abs(dy) / 28 + ((dx || dy) && roomAt(q) !== room ? 15 : 0);
          if (cost < least) { least = cost; x.labelAt = q; }
          if (least === 0) break search;
        }
      }
    }
    drawn.add(at(x.labelAt), 30);
    labels.push(at(x.labelAt));
  }

  const all: Rect[] = [...states, ...labels, ...dots.map((x) => ({ x: x.at.x - 6, y: x.at.y - 6, w: 12, h: 12 })), ...ways.flatMap(({ on }) => Array.from({ length: 11 }, (_, i) => around(on(i / 10), 2)))];
  const x0 = Math.min(0, ...all.map((r) => r.x)) - 30;
  const y0 = Math.min(0, ...all.map((r) => r.y)) - 30;
  const bounds = { x: x0, y: y0, w: Math.max(240, ...all.map((r) => r.x + r.w)) + 30 - x0, h: Math.max(120, ...all.map((r) => r.y + r.h)) + 30 - y0 };
  // By ID, so that the drawing of a line does not move among the others, and loses the keyboard, when its order changes.
  out.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { states, transitions: out, dots, places, leftOut, bounds };
}
