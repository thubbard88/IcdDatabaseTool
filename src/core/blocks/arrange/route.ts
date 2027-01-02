import type { Point } from './types';
import { CLEAR, LANE, SEP, STUB } from './sizes';

/**
 * The routes of the lines, around blocks that can stand anywhere. Lines are routed one after another. A route may cross
 * another line, but it may not lie on a line of another out port: so each line takes a free lane.
 *
 * First the usual shapes are tried: straight, one upright step, or a way over or under. Only where none of them is free,
 * the route is searched on a grid.
 */

export interface Rect { x: number; y: number; width: number; height: number }
/** One line: its out port and its in port, the numbers of their blocks, and the number of the out port as `net`. */
export interface Wire { net: number; from: Point; fromRect: number; to: Point; toRect: number }
export interface Route { points: Point[]; clean: boolean }

type Span = [lo: number, hi: number] | null;
interface Segment { at: number; lo: number; hi: number; net: number; /** The number of its wire, or -1 for the end at a port. */ wire: number }

/** Lanes that are tried from one port. */
const LANES = 200;
/** Beside each edge of a block, the lanes that the search knows. */
const BESIDE = 3;
/** Between two parts of lines that lie behind each other. */
const TOUCH = 2;
const BAND = 128;
/** What one bend costs in the search, as a length. */
const BEND = 40;
/** The most that the search looks at, for all lines in the first round, and again in all later rounds: the time stays bounded. */
const SEARCH_ALL = 200_000;
/** For one line it is less in a large diagram: a long search there is nearly always for a port that other lines shut in. */
const searchLine = (wires: number): number => Math.max(2_000, Math.min(20_000, Math.floor(2_000_000 / wires)));

/**
 * How often a block, a line or a lane was looked at since the program started. Nearly all the time of a large diagram
 * goes there. The tests limit this count and not the time: it is the same on every computer, however busy.
 */
export const work = { looks: 0 };

/** The place of the first value that is not less. */
const lowerBound = (values: number[], x: number) => {
  let [lo, hi] = [0, values.length];
  while (lo < hi) { const mid = (lo + hi) >> 1; if (values[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
};

/** The blocks and lines that are in the way of level lines, or, turned, of upright lines. */
class Side {
  private blocks = new Map<number, Rect[]>();
  private lines = new Map<number, Segment[]>();
  /** For one straight line, the parts that blocks take. Blocks do not move, and many lines ask for the same. */
  private parts = new Map<number, number[]>();

  constructor(rects: Rect[], private readonly level: boolean) {
    for (const r of rects) {
      const [from, size] = level ? [r.y, r.height] : [r.x, r.width];
      for (let b = Math.floor((from - CLEAR) / BAND); b <= Math.floor((from + size + CLEAR) / BAND); b++) {
        const list = this.blocks.get(b);
        if (list) list.push(r); else this.blocks.set(b, [r]);
      }
    }
  }

  add(at: number, a: number, b: number, net: number, wire: number): void {
    const key = Math.floor(at / SEP);
    const s = { at, lo: Math.min(a, b), hi: Math.max(a, b), net, wire };
    const list = this.lines.get(key);
    if (list) list.push(s); else this.lines.set(key, [s]);
  }

  remove(at: number, wire: number): void {
    const key = Math.floor(at / SEP);
    this.lines.set(key, (this.lines.get(key) ?? []).filter((s) => s.wire !== wire));
  }

  /** Where blocks are in the way of the straight line at `at`: start, end, start, end, …, in order. */
  private taken(at: number, skip?: Rect[]): number[] {
    const known = skip ? undefined : this.parts.get(at);
    if (known) return known;
    const found: [number, number][] = [];
    for (const r of this.blocks.get(Math.floor(at / BAND)) ?? []) {
      work.looks++;
      if (skip?.includes(r)) continue;
      const [top, height, left, width] = this.level ? [r.y, r.height, r.x, r.width] : [r.x, r.width, r.y, r.height];
      if (at > top - CLEAR && at < top + height + CLEAR) found.push([left - CLEAR, left + width + CLEAR]);
    }
    const parts: number[] = [];
    for (const [lo, hi] of found.sort((a, b) => a[0] - b[0])) {
      if (parts.length && lo < parts[parts.length - 1]) parts[parts.length - 1] = Math.max(parts[parts.length - 1], hi);
      else parts.push(lo, hi);
    }
    if (!skip) this.parts.set(at, parts);
    return parts;
  }

  /** True when a block takes any of the straight line at `at` between `a` and `b`. */
  blocked(at: number, a: number, b: number): boolean {
    work.looks++;
    const parts = this.taken(at);
    const lo = Math.min(a, b);
    let i = lowerBound(parts, lo);
    if (parts[i] === lo) i++;
    // An odd number of starts and ends before `lo` means that `lo` is inside a block.
    return i % 2 === 1 || (i < parts.length && parts[i] < Math.max(a, b));
  }

  /** True when the straight line at `at` is free from `a` to `b`. The same as `span`, but it stops at the first thing in the way. */
  clear(at: number, a: number, b: number, net: number): boolean {
    if (this.blocked(at, a, b)) return false;
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const key = Math.floor(at / SEP);
    for (let k = key - 1; k <= key + 1; k++) {
      for (const s of this.lines.get(k) ?? []) {
        work.looks++;
        if (s.lo - TOUCH < hi && s.hi + TOUCH > lo && s.net !== net && Math.abs(s.at - at) < SEP) return false;
      }
    }
    return true;
  }

  /** The longest free part around `from` of the straight line at `at`, or null where `from` is not free. */
  span(at: number, from: number, net: number, skip?: Rect[]): Span {
    work.looks++;
    const parts = this.taken(at, skip);
    // The number of the starts and ends that lie before `from`. An odd number means inside a block.
    const i = lowerBound(parts, from);
    if (i % 2 === 1 && from < parts[i]) return null;
    let lo = i > 0 ? parts[i - 1] : -Infinity;
    let hi = i < parts.length ? parts[i] : Infinity;
    if (i % 2 === 1) { lo = parts[i]; hi = i + 1 < parts.length ? parts[i + 1] : Infinity; }
    const key = Math.floor(at / SEP);
    for (let k = key - 1; k <= key + 1; k++) {
      for (const s of this.lines.get(k) ?? []) {
        work.looks++;
        if (s.net === net || Math.abs(s.at - at) >= SEP) continue;
        if (from <= s.lo - TOUCH) hi = Math.min(hi, s.lo - TOUCH);
        else if (from >= s.hi + TOUCH) lo = Math.max(lo, s.hi + TOUCH);
        else return null;
      }
    }
    return [lo, hi];
  }
}

const within = (span: Span, x: number) => span !== null && x >= span[0] && x <= span[1];

/** Without points twice, and without points in the middle of a straight part. */
function simplified(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const a = out.at(-2);
    const b = out.at(-1);
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

const sortedUnique = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/** A heap of numbers of entries, the least cost first, and of equal cost the oldest. */
class Heap {
  private items: number[] = [];
  constructor(private readonly costs: number[]) {}
  private before(a: number, b: number) { return this.costs[a] < this.costs[b] || (this.costs[a] === this.costs[b] && a < b); }
  get size() { return this.items.length; }
  push(id: number): void {
    const h = this.items;
    let i = h.push(id) - 1;
    while (i && this.before(id, h[(i - 1) >> 1])) { h[i] = h[(i - 1) >> 1]; i = (i - 1) >> 1; }
    h[i] = id;
  }
  pop(): number {
    const h = this.items;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= h.length) break;
        if (c + 1 < h.length && this.before(h[c + 1], h[c])) c++;
        if (!this.before(h[c], last)) break;
        h[i] = h[c];
        i = c;
      }
      h[i] = last;
    }
    return top;
  }
}

/** What the search may still look at. */
interface Budget { steps: number }

class Router {
  private readonly level: Side;
  private readonly upright: Side;
  /** Lanes for a way over or under: beside each block, and outside of all of them. */
  private readonly ways: number[];
  private readonly gridX: number[];
  private readonly gridY: number[];
  /** The most that one search looks at. */
  private readonly most: number;
  /** The lanes that the lines of each out port already use: a further line tries them first, so that they share a trunk. */
  private readonly trunkX = new Map<number, number[]>();
  private readonly trunkY = new Map<number, number[]>();

  constructor(private readonly rects: Rect[], count: number, private readonly budget: Budget) {
    this.most = searchLine(count);
    this.level = new Side(rects, true);
    this.upright = new Side(rects, false);
    const beside = (lo: number, size: number) => Array.from({ length: BESIDE }, (_, k) => [lo - CLEAR - k * LANE, lo + size + CLEAR + k * LANE]).flat();
    const top = Math.min(0, ...rects.map((r) => r.y));
    const bottom = Math.max(0, ...rects.map((r) => r.y + r.height));
    const outside = Array.from({ length: count + 8 }, (_, k) => [top - CLEAR - k * LANE, bottom + CLEAR + k * LANE]).flat();
    this.ways = sortedUnique([...rects.flatMap((r) => beside(r.y, r.height)), ...outside]);
    this.gridY = this.ways.filter((y) => y >= top - CLEAR - 12 * LANE && y <= bottom + CLEAR + 12 * LANE);
    const left = Math.min(0, ...rects.map((r) => r.x));
    const right = Math.max(0, ...rects.map((r) => r.x + r.width));
    this.gridX = sortedUnique([...rects.flatMap((r) => beside(r.x, r.width)), ...Array.from({ length: 12 }, (_, k) => [left - CLEAR - k * LANE, right + CLEAR + k * LANE]).flat()]);
  }

  /** Keeps the straight end of a line at each port free, before any line is routed. */
  reserve(w: Wire): void {
    this.level.add(w.from.y, w.from.x, w.from.x + STUB, w.net, -1);
    this.level.add(w.to.y, w.to.x - STUB, w.to.x, w.net, -1);
  }

  /** With `keep` false, the route does not take its lanes. */
  route(w: Wire, id: number, keep = true): Route {
    const [own, other] = [this.rects[w.fromRect], this.rects[w.toRect]];
    const out = this.level.span(w.from.y, w.from.x, w.net, [own]);
    const into = this.level.span(w.to.y, w.to.x, w.net, [other]);
    // Two level ports that face each other need no room to turn, however near they are.
    const straight = w.from.y === w.to.y && w.to.x > w.from.x && within(this.level.span(w.from.y, w.from.x, w.net, [own, other]), w.to.x);
    const points = straight ? [w.from, w.to] : within(out, w.from.x + STUB) && within(into, w.to.x - STUB) ? this.shaped(w, out![1], into![0]) ?? this.search(w) : null;
    if (!points) return { points: this.short(w), clean: false };
    const clean = simplified(points);
    if (keep) this.keep(w.net, id, clean);
    return { points: clean, clean: true };
  }

  /** Takes the route of a wire away again, so that its lanes are free. */
  lift(id: number, points: Point[]): void {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      if (a.y === b.y) this.level.remove(a.y, id); else this.upright.remove(a.x, id);
    }
  }

  keep(net: number, id: number, points: Point[]): void {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const level = a.y === b.y;
      if (level) this.level.add(a.y, a.x, b.x, net, id); else this.upright.add(a.x, a.y, b.y, net, id);
      if (i === 1 || i === points.length - 1) continue;
      const trunk = level ? this.trunkY : this.trunkX;
      trunk.set(net, [...(trunk.get(net) ?? []), level ? a.y : a.x]);
    }
  }

  /** The route that is drawn when none is free. */
  private short({ from, to }: Wire): Point[] {
    if (to.x - from.x >= 2 * STUB) {
      const x = (from.x + to.x) / 2;
      return simplified([from, { x, y: from.y }, { x, y: to.y }, to]);
    }
    const y = (from.y + to.y) / 2;
    const [a, b] = [from.x + STUB, to.x - STUB];
    return simplified([from, { x: a, y: from.y }, { x: a, y }, { x: b, y }, { x: b, y: to.y }, to]);
  }

  /** `reach` is how far right the level line from the out port is free, `back` how far left the one into the in port. */
  private shaped(w: Wire, reach: number, back: number): Point[] | null {
    const { from: s, to: t, net } = w;
    /**
     * The upright lanes beside one port: first those that this out port already uses, then from the port outwards. The
     * answer is the first lane that is free from the height of the port to the height `y`. Lanes are looked at only when
     * one is needed.
     */
    const lanes = (port: Point, first: number, step: number, limit: number) => {
      const own = (this.trunkX.get(net) ?? []).filter((x) => (x - first) * step >= 0 && (limit - x) * step >= 0);
      const list: { x: number; span: [number, number] }[] = [];
      let tried = 0;
      // The highest and the lowest height that any lane of the list reaches.
      let [top, bottom] = [Infinity, -Infinity];
      let all = false;
      const more = () => {
        while (tried < own.length + LANES) {
          const x = tried < own.length ? own[tried] : first + step * LANE * (tried - own.length);
          if (tried >= own.length && (limit - x) * step < 0) return false;
          tried++;
          const span = this.upright.span(x, port.y, net);
          if (span) { list.push({ x, span }); top = Math.min(top, span[0]); bottom = Math.max(bottom, span[1]); return true; }
        }
        all = true;
        return false;
      };
      return {
        to: (y: number, fits: (x: number) => boolean = () => true) => {
          // Outside of `top` and `bottom` no lane of the list reaches `y`: only a new one can.
          for (let i = y < top || y > bottom ? list.length : 0; i < list.length || more(); i++) {
            work.looks++;
            if (within(list[i].span, y) && fits(list[i].x)) return list[i];
          }
          return undefined;
        },
        /** No lane reaches `y`, and so none reaches further up (`up`) or down. Known only when all lanes are looked at. */
        past: (y: number, up: boolean) => all && (up ? y < top : y > bottom),
      };
    };
    const a = lanes(s, s.x + STUB, 1, reach);
    const middle = t.x > s.x ? a.to(t.y, (x) => x <= t.x - STUB && x >= back) : undefined;
    if (middle) return [s, { x: middle.x, y: s.y }, { x: middle.x, y: t.y }, t];

    const b = lanes(t, t.x - STUB, -1, back);
    const over = (y: number): Point[] | null => {
      if (Math.abs(y - s.y) < SEP || Math.abs(y - t.y) < SEP) return null;
      // A way back runs at least from the stub of the in port to the stub of the out port. Most heights have a block there.
      if (t.x - STUB < s.x + STUB && this.level.blocked(y, t.x - STUB, s.x + STUB)) return null;
      const from = a.to(y);
      const to = from && b.to(y);
      if (!from || !to || !this.level.clear(y, from.x, to.x, net)) return null;
      return [s, { x: from.x, y: s.y }, { x: from.x, y }, { x: to.x, y }, { x: to.x, y: t.y }, t];
    };
    const cost = (y: number) => Math.abs(y - s.y) + Math.abs(y - t.y);
    for (const y of this.trunkY.get(net) ?? []) { const found = over(y); if (found) return found; }
    /** The lanes from the cheapest one outwards: down the list from `low`, up the list from `high`. */
    const walk = (low: number, high: number) => {
      let i = lowerBound(this.ways, low);
      if (this.ways[i] !== low) i--;
      let j = lowerBound(this.ways, high);
      if (j === i) j++;
      while (i >= 0 || j < this.ways.length) {
        const down = j >= this.ways.length || (i >= 0 && cost(this.ways[i]) <= cost(this.ways[j]));
        const y = this.ways[down ? i-- : j++];
        const found = over(y);
        if (found) return found;
        // A way that is further out can then not be reached either.
        if (a.past(y, down) || b.past(y, down)) { if (down) i = -1; else j = this.ways.length; }
      }
      return null;
    };
    // A line that goes back to the left runs above or below all blocks that stand in its way.
    if (t.x <= s.x) {
      const own = w.fromRect === w.toRect ? [this.rects[w.fromRect]] : this.rects.filter((r) => r.x < s.x + STUB && r.x + r.width > t.x - STUB);
      const found = walk(Math.min(s.y, t.y, ...own.map((r) => r.y)) - CLEAR, Math.max(s.y, t.y, ...own.map((r) => r.y + r.height)) + CLEAR);
      if (found) return found;
    }
    const mid = (s.y + t.y) / 2;
    return walk(mid, mid);
  }

  /** The shortest route with few bends on a grid (A*), or null. */
  private search({ from: s, to: t, net }: Wire): Point[] | null {
    if (this.budget.steps <= 0) return null;
    const start = { x: s.x + STUB, y: s.y };
    const goal = { x: t.x - STUB, y: t.y };
    const xs = sortedUnique([...this.gridX, start.x, goal.x]);
    const ys = sortedUnique([...this.gridY, start.y, goal.y]);
    // Right, down, left, up.
    const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const goalX = lowerBound(xs, goal.x);
    const goalY = lowerBound(ys, goal.y);
    const entries: { ix: number; iy: number; dir: number; length: number; before: number }[] = [];
    const costs: number[] = [];
    const heap = new Heap(costs);
    const best = new Map<number, number>();
    const add = (ix: number, iy: number, dir: number, length: number, before: number) => {
      const key = (ix * ys.length + iy) * 4 + dir;
      if ((best.get(key) ?? Infinity) <= length) return;
      best.set(key, length);
      costs.push(length + Math.abs(xs[ix] - goal.x) + Math.abs(ys[iy] - goal.y));
      heap.push(entries.push({ ix, iy, dir, length, before }) - 1);
    };
    add(lowerBound(xs, start.x), lowerBound(ys, start.y), 0, 0, -1);
    for (let looked = 0; heap.size && looked < this.most && this.budget.steps > 0; looked++, this.budget.steps--) {
      const id = heap.pop();
      const e = entries[id];
      // The line enters the in port to the right, so it must not arrive going left.
      if (e.ix === goalX && e.iy === goalY && e.dir !== 2) {
        const way: Point[] = [t];
        for (let i = id; i >= 0; i = entries[i].before) way.push({ x: xs[entries[i].ix], y: ys[entries[i].iy] });
        way.push(s);
        return way.reverse();
      }
      for (let dir = 0; dir < 4; dir++) {
        if (dir === (e.dir + 2) % 4) continue;
        const [ix, iy] = [e.ix + STEPS[dir][0], e.iy + STEPS[dir][1]];
        if (ix < 0 || iy < 0 || ix >= xs.length || iy >= ys.length) continue;
        const [x, y, nx, ny] = [xs[e.ix], ys[e.iy], xs[ix], ys[iy]];
        const free = dir % 2 === 0 ? within(this.level.span(y, x, net), nx) : within(this.upright.span(x, y, net), ny);
        if (free) add(ix, iy, dir, e.length + Math.abs(nx - x) + Math.abs(ny - y) + (dir === e.dir ? 0 : BEND), id);
      }
    }
    return null;
  }
}

/** The most times that all lines are routed anew because some got no route. */
const ROUNDS = 8;
/** With blocks that a person placed there may be no free way at all: then it ends after so many rounds without a gain. */
const IDLE = 2;

/**
 * A route for each wire, in the order of the wires. Wires with the same `net` may lie on each other. `placed`: a person
 * placed a block. `old`: routes that stay as they are. The others are then routed around them, in one round only.
 */
export function routes(rects: Rect[], wires: Wire[], placed: boolean, old?: (Point[] | undefined)[]): Route[] {
  // A second line into one in port cannot be kept apart from the first one: no lane is kept for it.
  const taken = new Map<string, number>();
  const shared = wires.map((w) => {
    const key = `${w.toRect} ${w.to.x} ${w.to.y}`;
    if (!taken.has(key)) taken.set(key, w.net);
    return taken.get(key) !== w.net;
  });
  const far = (w: Wire) => Math.abs(w.to.x - w.from.x) + Math.abs(w.to.y - w.from.y);
  const nearest = new Map<number, number>();
  for (const w of wires) nearest.set(w.net, Math.min(nearest.get(w.net) ?? Infinity, far(w)));
  // Short lines first, and the lines of one out port one after another.
  const order = wires.map((_, i) => i).sort((i, j) => nearest.get(wires[i].net)! - nearest.get(wires[j].net)! || wires[i].net - wires[j].net || far(wires[i]) - far(wires[j]) || i - j);
  let best = inOrder(rects, wires, shared, order, { steps: SEARCH_ALL }, old);
  if (old) return best.found;
  // A line can be shut in by the lines before it. So the lines that got no route go first in the next round.
  const first = new Set<number>();
  const budget = { steps: SEARCH_ALL };
  let last = best;
  // A line that gets no route when only the blocks and the ends of the lines are there gets none in any order. No
  // further round can help such a line.
  const alone = new Router(rects, wires.length, { steps: SEARCH_ALL });
  wires.forEach((w, i) => { if (!shared[i] && best.left.length) alone.reserve(w); });
  const known = new Map<number, boolean>();
  const possible = (i: number) => {
    if (!known.has(i)) known.set(i, alone.route(wires[i], i, false).clean);
    return known.get(i)!;
  };
  for (let round = 0, idle = 0; round < ROUNDS && (!placed || idle < IDLE) && best.left.some(possible) && budget.steps > 0; round++) {
    for (const i of last.left) first.add(i);
    last = inOrder(rects, wires, shared, [...order.filter((i) => first.has(i)), ...order.filter((i) => !first.has(i))], budget);
    if (last.left.length < best.left.length) { best = last; idle = 0; } else idle++;
  }
  return best.found;
}

/** Routes the wires one after another. `left` are the wires without a free route, without the second lines into an in port. */
function inOrder(rects: Rect[], wires: Wire[], shared: boolean[], order: number[], budget: Budget, old?: (Point[] | undefined)[]): { found: Route[]; left: number[] } {
  const router = new Router(rects, wires.length, budget);
  wires.forEach((w, i) => { if (!shared[i]) router.reserve(w); });
  const found = new Array<Route>(wires.length);
  old?.forEach((points, i) => {
    if (!points || shared[i]) return;
    router.keep(wires[i].net, i, points);
    found[i] = { points, clean: true };
  });
  for (const i of order) found[i] ??= shared[i] ? { points: router.route(wires[i], i).points, clean: false } : router.route(wires[i], i);
  for (const i of order) if (!found[i].clean && !shared[i]) again(router, wires, found, i);
  return { found, left: order.filter((i) => !found[i].clean && !shared[i]) };
}

/** How far from a port a line can be the reason that no route leaves it. */
const NEAR = 60;
/** The most lines that are moved to make room for one. */
const MOVED = 40;

/** Moves the lines near the two ports of wire `i` out of the way, routes it, and then routes them again. Kept only when all are free. */
function again(router: Router, wires: Wire[], found: Route[], i: number): void {
  const { from, to } = wires[i];
  const boxes = [[from.x, from.x + NEAR, from.y], [to.x - NEAR, to.x, to.y]];
  const near = (points: Point[]) => points.slice(1).some((b, k) => {
    const a = points[k];
    return boxes.some(([left, right, y]) => Math.max(a.x, b.x) >= left && Math.min(a.x, b.x) <= right && Math.max(a.y, b.y) >= y - NEAR / 2 && Math.min(a.y, b.y) <= y + NEAR / 2);
  });
  const moved = wires.flatMap((_, j) => (found[j].clean && near(found[j].points) ? [j] : []));
  if (!moved.length || moved.length > MOVED) return;
  for (const j of moved) router.lift(j, found[j].points);
  const made: [number, Route][] = [];
  for (const j of [i, ...moved]) {
    const route = router.route(wires[j], j);
    if (!route.clean) break;
    made.push([j, route]);
  }
  if (made.length > moved.length) { for (const [j, route] of made) found[j] = route; return; }
  for (const [j, route] of made) router.lift(j, route.points);
  for (const j of moved) router.keep(wires[j].net, j, found[j].points);
}
