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
/** The room that a state keeps to its neighbour when it is pushed off it. */
const APART = 24;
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

/** The words on a transition: its condition as typed, in [ ]. Nothing for one that is always true and leaves its source. */
export function transitionText(t: ChartTransition, sort: Sort): string {
  const condition = t.condition === undefined ? '' : `[${short(t.condition.replace(/\s+/g, ' '), 32)}]`;
  return sort === 'inner' ? `inner ${condition}`.trim() : condition;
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

/** On a curve with one control point. */
const onCurve = (a: Point, c: Point, b: Point, t: number): Point => ({
  x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
  y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
});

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

/** `moved`: states that give way where they lie on another one, as one that a person just set down. */
export function drawChart(p: Project, block: SoftwareBlock, given?: Record<string, Point>, moved: ReadonlySet<string> = new Set()): ChartDrawing {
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
  const labelWidth = (t: ChartTransition) => transitionText(t, sortOf(tree, t)).length * LABEL_CHAR;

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
    const gapX = clamp(between.reduce((most, t) => Math.max(most, labelWidth(t) + 48), 0), LEAST_GAP_X, MOST_GAP_X);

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
      w: Math.max(LEAST_W, text, IN_LEFT + Math.max(...taken.map((r) => r.x + r.w)) + right),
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

  const labels: Rect[] = [];
  const blocking = states.map((s): Rect => (s.outer ? { x: s.x, y: s.y, w: s.w, h: HEAD + s.rows.length * ROW } : s));
  const out: DrawnTransition[] = [];
  /** The way of each line, from 0 at its start to 1. */
  const ways: ((u: number) => Point)[] = [];
  for (const t of drawable) {
    const a = box.get(t.from)!;
    const b = box.get(t.to)!;
    const sort = sortOf(tree, t);
    const k = nth.get(pair(t)) ?? 0;
    nth.set(pair(t), k + 1);
    const shift = (k - (many.get(pair(t))! - 1) / 2) * 26;
    let from: Point;
    let to: Point;
    let bend: Point;
    let d: string;
    let on: (u: number) => Point;
    if (sort === 'self') {
      const up = 20 + k * 14;
      const x = a.x + a.w;
      const points = [{ x: x - 40 - k * 10, y: a.y }, { x: x - 40 - k * 10, y: a.y - up }, { x: x + up, y: a.y - up }, { x: x + up, y: a.y + 20 }, { x, y: a.y + 20 }];
      [from, to] = [points[0], points[4]];
      d = `M ${points.map((q) => `${q.x} ${q.y}`).join(' L ')}`;
      // The words stand to the right of the loop.
      const right = x + up + 6 + (transitionText(t, sort).length * LABEL_CHAR + 10) / 2;
      on = (u) => ({ x: right, y: points[1].y + 40 * (u - 0.5) + 10 });
    } else {
      if (sort === 'inner' || sort === 'to outer') {
        const [big, small] = sort === 'inner' ? [a, b] : [b, a];
        const c = centre(small);
        // The nearest edge of the outer state. The side of the dot and the top, where the name is, come last.
        const sides = [
          { far: big.x + big.w - small.x - small.w, outer: { x: big.x + big.w, y: 0 }, inner: { x: small.x + small.w, y: 0 }, across: true },
          { far: big.y + big.h - small.y - small.h + 40, outer: { x: 0, y: big.y + big.h }, inner: { x: 0, y: small.y + small.h }, across: false },
          { far: small.x - big.x + 80, outer: { x: big.x, y: 0 }, inner: { x: small.x, y: 0 }, across: true },
        ].sort((p1, p2) => p1.far - p2.far)[0];
        const along = sides.across ? clamp(c.y + shift, small.y + 6, small.y + small.h - 6) : clamp(c.x + shift, small.x + 10, small.x + small.w - 10);
        const edge = (q: Point): Point => (sides.across ? { x: q.x, y: along } : { x: along, y: q.y });
        [from, to] = sort === 'inner' ? [edge(sides.outer), edge(sides.inner)] : [edge(sides.inner), edge(sides.outer)];
        bend = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      } else {
        // From the same side whichever way the line goes, so that there and back lie beside each other.
        const [first, second] = t.from < t.to ? [a, b] : [b, a];
        const [c1, c2] = [centre(first), centre(second)];
        const length = Math.hypot(c2.x - c1.x, c2.y - c1.y) || 1;
        const n = { x: -(c2.y - c1.y) / length, y: (c2.x - c1.x) / length };
        const start = { x: clamp(centre(a).x + n.x * shift, a.x + 6, a.x + a.w - 6), y: clamp(centre(a).y + n.y * shift, a.y + 6, a.y + a.h - 6) };
        const end = { x: clamp(centre(b).x + n.x * shift, b.x + 6, b.x + b.w - 6), y: clamp(centre(b).y + n.y * shift, b.y + 6, b.y + b.h - 6) };
        const mine = new Set([...chain(a.id), ...chain(b.id)]);
        const others = states.filter((s) => !mine.has(s.id) && !chain(s.id).includes(a.id) && !chain(s.id).includes(b.id));
        const curve = (side: number) => {
          const c = { x: (start.x + end.x) / 2 + n.x * side, y: (start.y + end.y) / 2 + n.y * side };
          const p1 = edgeOf(a, start, c);
          const p2 = edgeOf(b, end, c);
          const mid = { x: (p1.x + p2.x) / 2 + n.x * side, y: (p1.y + p2.y) / 2 + n.y * side };
          let hits = 0;
          for (let u = 0.05; u < 1; u += 0.05) { const q = onCurve(p1, mid, p2, u); if (others.some((s) => q.x > s.x && q.x < s.x + s.w && q.y > s.y && q.y < s.y + s.h)) hits++; }
          return { p1, p2, mid, hits };
        };
        let best = curve(0);
        for (const side of [60, -60, 120, -120, 200, -200]) {
          if (!best.hits) break;
          const next = curve(side);
          if (next.hits < best.hits) best = next;
        }
        [from, to, bend] = [best.p1, best.p2, best.mid];
      }
      d = `M ${from.x} ${from.y} Q ${bend.x} ${bend.y} ${to.x} ${to.y}`;
      const [p1, c, p2] = [from, bend, to];
      on = (u) => onCurve(p1, c, p2, u);
    }
    const duplicate = drawable.some((x) => x !== t && sortKey(x) === sortKey(t) && x.order === t.order);
    const orderAt = sort === 'self' ? { x: from.x, y: from.y - 10 } : on(Math.min(0.5, 16 / (Math.hypot(to.x - from.x, to.y - from.y) || 1)));
    out.push({
      id: t.id, t, sort, d, from, to, orderAt, text: transitionText(t, sort), labelAt: on(0.5),
      ...((sorts.get(sortKey(t))! > 1 || duplicate) && { order: t.order }),
    });
    ways.push(on);
  }

  // The words are set when all lines and numbers are known: at the first place where they cover no number, no other words and no state.
  for (const x of out) if (x.order !== undefined) labels.push({ x: x.orderAt.x - 8, y: x.orderAt.y - 8, w: 16, h: 16 });
  for (const [i, x] of out.entries()) {
    if (!x.text) continue;
    const w = x.text.length * LABEL_CHAR + 10;
    search: for (const dy of [0, -16, 16, -32, 32]) {
      for (const u of [0.5, 0.38, 0.62, 0.26, 0.74]) {
        const q = ways[i](u);
        const r = { x: q.x - w / 2, y: q.y + dy - 9, w, h: 18 };
        if (!labels.some((o) => overlaps(r, o, 2)) && !blocking.some((o) => overlaps(r, o, 0))) { x.labelAt = { x: q.x, y: q.y + dy }; break search; }
      }
    }
    labels.push({ x: x.labelAt.x - w / 2, y: x.labelAt.y - 9, w, h: 18 });
  }

  const all: Rect[] = [...states, ...labels, ...dots.map((x) => ({ x: x.at.x - 6, y: x.at.y - 6, w: 12, h: 12 })), ...out.filter((x) => x.sort === 'self').map((x) => ({ x: x.to.x, y: x.from.y - 48, w: 40, h: 48 }))];
  const x0 = Math.min(0, ...all.map((r) => r.x)) - 30;
  const y0 = Math.min(0, ...all.map((r) => r.y)) - 30;
  const bounds = { x: x0, y: y0, w: Math.max(240, ...all.map((r) => r.x + r.w)) + 30 - x0, h: Math.max(120, ...all.map((r) => r.y + r.h)) + 30 - y0 };
  // By ID, so that the drawing of a line does not move among the others, and loses the keyboard, when its order changes.
  out.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { states, transitions: out, dots, places, leftOut, bounds };
}
