import { missingWords, shortNames, type Group, type Missing, type Overview, type Pair } from '../../core/overview';

/**
 * Places the overview: a box for each group in columns, those that mostly send on the left, and one line for each pair of
 * groups. Lines run between the boxes and never behind one. Where lines meet a box, those of the same kinds of bus and the
 * same direction meet at one place, with the kinds in words, so that a line can be read without its colour.
 */

export const BOX_W = 180;
export const PAD = 9;
export const NAME_LINE = 16;
export const TEXT_LINE = 14;
const PORT_LINE = 15;
const BOX_GAP = 14;
const LANE = 9;
/** Between two columns. */
const GAP_MIN = 48;
const GAP_MAX = 120;
/** How far a line between two boxes of one column goes out. */
const BULGE = 36;
/** In one column alone, where all lines are beside it. */
const MOST_BULGE = 130;
/** The drawing shrinks to fit down to this, where its text is still readable. Below it, it scrolls. */
export const OVERVIEW_SMALLEST = 0.8;
/** What one screen has room for, below the title. */
const HIGH = 660;
/** Lines of LRU names in a box, until the rest is counted. */
const NAMES = 4;

export interface Port { side: 'left' | 'right'; y: number; words: string; /** Lines arrive here, leave here, or both. */ way: 'in' | 'out' | 'both' | 'none'; state: Pair['state']; /** Pair.id of its lines. */ pairs: string[] }
export interface Box { group: Group; x: number; y: number; h: number; name: string[]; lrus: string[]; /** What should reach it, or pass inside it, and does not: "1 message". */ missing: string; ports: Port[] }
export interface Line { pair: Pair; d: string; /** Where its words go when it is pointed at. */ at: [number, number]; /** Arrow heads at its beginning and end. */ heads: [boolean, boolean]; }
export interface Drawing { boxes: Box[]; lines: Line[]; w: number; h: number }

/** Text broken at its spaces into lines of about this width. */
function wrap(text: string, width: number, perChar: number): string[] {
  const most = Math.max(1, Math.floor(width / perChar));
  const out: string[] = [];
  for (const word of text.split(' ')) {
    const last = out[out.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= most) out[out.length - 1] = `${last} ${word}`; else out.push(word);
  }
  return out;
}
/** The LRUs of a group in at most four lines, the ones that do not fit as a number. */
export function namesIn(names: string[]): string[] {
  const entries = shortNames(names);
  const count = (xs: string[]) => xs.reduce((n, x) => n + (names.includes(x) ? 1 : shortCount(x)), 0);
  for (let n = entries.length; n > 0; n--) {
    const rest = names.length - count(entries.slice(0, n));
    const lines = wrap(entries.slice(0, n).map((x) => x.replace(/ /g, '\u00a0')).join(', ') + (rest ? ` and ${rest}\u00a0more` : ''), BOX_W - 2 * PAD, 6.1);
    if (lines.length <= NAMES || n === 1) return lines.slice(0, NAMES);
  }
  return [];
}
const shortCount = (range: string) => { const n = [...range.matchAll(/(\d+)(?= to |$)/g)].map((x) => Number(x[1])); return n[1] - n[0] + 1; };

interface Node { group?: Group; col: number; h: number; y: number; near: Node[] }

/** How much each wish counts: columns of one height, and lines that run to the right. */
interface Wish { even: number; right: number }
const WISHES: Wish[] = [0.5, 1, 2, 4].flatMap((even) => [1, 3, 8].map((right) => ({ even, right })));

/** A column for each group. Each is moved while that makes it better: short lines, few inside one column, sending to the right, and no column much higher than the others. */
function columns(groups: Group[], pairs: Pair[], heights: Map<string, number>, count: number, wish: Wish): Map<string, number> {
  const col = new Map(groups.map((g, i) => [g.id, Math.min(count - 1, Math.floor((i * count) / groups.length))]));
  const own = new Map(groups.map((g) => [g.id, pairs.filter((x) => x.a === g.id || x.b === g.id)]));
  const span = (p: Pair) => {
    const s = col.get(p.b)! - col.get(p.a)!;
    const right = p.forth && !p.back ? s : Math.abs(s);
    return s === 0 ? 3 : (Math.abs(s) - 1) * 1.1 + (right < 0 ? wish.right : 0);
  };
  const fill = Array.from({ length: count }, () => 0);
  const lanes = (p: Pair, sign: number) => { const [x, y] = [col.get(p.a)!, col.get(p.b)!].sort((m, n) => m - n); for (let i = x + 1; i < y; i++) fill[i] += sign * LANE; };
  for (const g of groups) fill[col.get(g.id)!] += heights.get(g.id)! + BOX_GAP;
  for (const p of pairs) lanes(p, 1);
  const uneven = () => fill.reduce((n, x) => n + (x / 100) ** 2, 0) * wish.even;
  const move = (g: Group, to: number) => {
    for (const p of own.get(g.id)!) lanes(p, -1);
    fill[col.get(g.id)!] -= heights.get(g.id)! + BOX_GAP;
    col.set(g.id, to);
    fill[to] += heights.get(g.id)! + BOX_GAP;
    for (const p of own.get(g.id)!) lanes(p, 1);
  };
  for (let round = 0, better = true; better && round < 20; round++) {
    better = false;
    for (const g of groups) {
      const was = col.get(g.id)!;
      const cost = () => own.get(g.id)!.reduce((n, p) => n + span(p), 0) + uneven();
      let [best, least] = [was, cost()];
      for (let to = 0; to < count; to++) if (to !== was) { move(g, to); const c = cost(); if (c < least - 1e-9) [best, least] = [to, c]; }
      move(g, best);
      if (best !== was) better = true;
    }
    // Two that change places, where moving one alone would leave the columns uneven.
    const all = () => pairs.reduce((n, p) => n + span(p), 0) + uneven();
    let least = all();
    for (const [i, g] of groups.entries()) for (const other of groups.slice(i + 1)) {
      const [x, y] = [col.get(g.id)!, col.get(other.id)!];
      if (x === y) continue;
      move(g, y); move(other, x);
      const c = all();
      if (c < least - 1e-9) { least = c; better = true; } else { move(g, x); move(other, y); }
    }
  }
  return col;
}

const middle = (n: Node) => n.y + n.h / 2;
const gapAfter = (a: Node, b: Node) => (a.group && b.group ? BOX_GAP : a.group || b.group ? BOX_GAP * 0.7 : 0);

/** Crossings between two neighbouring columns, whose nodes are in order. */
function crossings(cols: Node[][]): number {
  let n = 0;
  for (let c = 0; c + 1 < cols.length; c++) {
    const place = new Map(cols[c + 1].map((x, i) => [x, i]));
    const ends = cols[c].flatMap((x) => x.near.filter((y) => y.col === c + 1).map((y) => place.get(y)!).sort((a, b) => a - b));
    for (let i = 0; i < ends.length; i++) for (let k = i + 1; k < ends.length; k++) if (ends[k] < ends[i]) n++;
  }
  return n;
}

/** One below the other, around the same middle in each column. */
function stack(c: Node[]): void {
  let y = 0;
  c.forEach((n, i) => { n.y = y; y += n.h + (c[i + 1] ? gapAfter(n, c[i + 1]) : 0); });
  for (const n of c) n.y -= y / 2;
}

/** Puts each column in the order with the fewest crossings that is found. */
function order(cols: Node[][]): void {
  cols.forEach(stack);
  let best = cols.map((c) => [...c]);
  let least = crossings(cols);
  for (let round = 0; round < 40; round++) {
    for (const c of round % 2 ? cols : [...cols].reverse()) {
      const pull = new Map(c.map((n) => [n, n.near.length ? n.near.reduce((s, x) => s + middle(x), 0) / n.near.length : middle(n)]));
      c.sort((a, b) => pull.get(a)! - pull.get(b)!);
      stack(c);
    }
    const now = crossings(cols);
    if (now < least) [least, best] = [now, cols.map((c) => [...c])];
  }
  best.forEach((c, i) => { cols[i].splice(0, c.length, ...c); stack(cols[i]); });
}

/** In that order, each as near as it can be to what it is joined to, and no lower or higher than the highest column needs. */
function settle(cols: Node[][]): void {
  cols.forEach(stack);
  const most = Math.max(...cols.map((c) => (c.length ? c[c.length - 1].y + c[c.length - 1].h : 0)));
  for (let round = 0; round < 30; round++) for (const c of cols) {
    const want = c.map((n) => (n.near.length ? n.near.reduce((s, x) => s + middle(x), 0) / n.near.length : middle(n)) - n.h / 2);
    const lowest = [...want]; const highest = [...want];
    for (let i = 1; i < c.length; i++) lowest[i] = Math.max(want[i], lowest[i - 1] + c[i - 1].h + gapAfter(c[i - 1], c[i]));
    for (let i = c.length - 2; i >= 0; i--) highest[i] = Math.min(want[i], highest[i + 1] - c[i].h - gapAfter(c[i], c[i + 1]));
    c.forEach((n, i) => { n.y = (lowest[i] + highest[i]) / 2; });
    for (let i = c.length - 1, end = most; i >= 0; i--) { c[i].y = Math.min(c[i].y, end - c[i].h); end = c[i].y - (i ? gapAfter(c[i - 1], c[i]) : 0); }
    for (let i = 0, from = -most; i < c.length; i++) { c[i].y = Math.max(c[i].y, from); from = c[i].y + c[i].h + (c[i + 1] ? gapAfter(c[i], c[i + 1]) : 0); }
  }
}

/** There is no room for "1 message and 1 discrete link" in a box. */
const short = (of: Missing[]) => { const links = new Set(of.flatMap((m) => m.links)).size; return links ? String(links + new Set(of.flatMap((m) => m.messages)).size) : missingWords(of); };

/** What stands beside the lines at a box. */
const wordsOf = (p: Pair) => (p.state === 'sent' ? p.kinds.join(', ') : p.state === 'missing' ? 'Not delivered' : `${[...new Set(p.silent!.buses.map((b) => b.protocol))].join(', ')}, no message`);

/** Several ways to place it, and the best of them: few crossings, not high, and sending to the right. */
export function overviewDrawing(o: Overview, room: number): Drawing {
  let best: { d: Drawing; cost: number } | undefined;
  for (const wish of WISHES) { const made = placed(o, room, wish); if (!best || made.cost < best.cost) best = made; }
  return best!.d;
}

function placed(o: Overview, room: number, wish: Wish): { d: Drawing; cost: number } {
  const pairs = o.pairs.filter((x) => x.drawn);
  const fit = (w: number) => Math.floor((w - BULGE + GAP_MIN) / (BOX_W + GAP_MIN));
  // Three columns where they fit once the drawing is made smaller, and fewer in a panel where they do not, so that nothing is cut.
  const count = Math.max(1, Math.min(Math.ceil(o.groups.length / 2), Math.max(Math.min(3, fit(room / OVERVIEW_SMALLEST)), Math.min(6, fit(room)))));
  const bulge = count === 1 ? Math.max(BULGE, Math.min(MOST_BULGE, room / OVERVIEW_SMALLEST - BOX_W)) : BULGE;
  const gap = count === 1 ? 0 : Math.max(GAP_MIN, Math.min(GAP_MAX, (room - BULGE - count * BOX_W) / (count - 1)));
  const name = new Map(o.groups.map((g) => [g.id, wrap(g.name, BOX_W - 2 * PAD, 7.4).slice(0, 3)]));
  const lrus = new Map(o.groups.map((g) => [g.id, namesIn(g.lrus.map((d) => d.id))]));
  const missing = new Map(o.groups.map((g) => [g.id, short(o.missing.filter((m) => m.to === g.id))]));
  const head = (id: string) => PAD + name.get(id)!.length * NAME_LINE + (lrus.get(id)!.length + (missing.get(id) ? 1 : 0)) * TEXT_LINE;

  // The direction of a line at one of its ends, and what tells the places on one side of a box apart.
  const wayAt = (p: Pair, id: string): Port['way'] => (p.state === 'wired' ? 'none' : p.forth && p.back ? 'both' : (p.forth ? p.a : p.b) === id ? 'out' : 'in');
  const tagAt = (p: Pair, id: string) => JSON.stringify([wordsOf(p), wayAt(p, id), p.state]);
  const guess = (id: string) => new Set(pairs.filter((p) => p.a === id || p.b === id).map((p) => tagAt(p, id))).size;
  const height = (id: string, rows: number) => head(id) + (rows ? 3 + rows * PORT_LINE : 0) + PAD - 2;
  const col = columns(o.groups, pairs, new Map(o.groups.map((g) => [g.id, height(g.id, Math.ceil(guess(g.id) * 0.7))])), count, wish);

  // Which side a line takes: towards the other box, and out to the right where both are in one column.
  const sideAt = (p: Pair, id: string): Port['side'] => { const other = p.a === id ? p.b : p.a; return col.get(other)! < col.get(id)! ? 'left' : 'right'; };
  const sides = new Map(o.groups.map((g) => {
    const at: Record<Port['side'], Map<string, Pair[]>> = { left: new Map(), right: new Map() };
    for (const p of pairs) if (p.a === g.id || p.b === g.id) { const m = at[sideAt(p, g.id)]; const t = tagAt(p, g.id); m.set(t, [...(m.get(t) ?? []), p]); }
    return [g.id, at];
  }));
  const wide = (tag: string) => (JSON.parse(tag)[0] as string).length * 6 + 6;
  /** Rows for the places of both sides. Two share one only if there is room for the words of both. */
  const rowsOf = (left: string[], right: string[]): [number[], number[]] => {
    const l = left.map((_, i) => i);
    const r: number[] = [];
    for (const t of right) { let row = r.length ? r[r.length - 1] + 1 : 0; while (left[row] !== undefined && wide(left[row]) + wide(t) > BOX_W - 2 * PAD - 8) row++; r.push(row); }
    return [l, r];
  };
  const nodes = new Map<string, Node>();
  const cols: Node[][] = Array.from({ length: count }, () => []);
  for (const g of o.groups) {
    const { left, right } = sides.get(g.id)!;
    const n: Node = { group: g, col: col.get(g.id)!, h: height(g.id, Math.max(left.size, right.size)), y: 0, near: [] };
    nodes.set(g.id, n); cols[n.col].push(n);
  }
  const chains = pairs.map((pair) => {
    const [from, to] = col.get(pair.a)! <= col.get(pair.b)! ? [pair.a, pair.b] : [pair.b, pair.a];
    const chain = [nodes.get(from)!];
    for (let c = col.get(from)! + 1; c < col.get(to)!; c++) { const lane: Node = { col: c, h: LANE, y: 0, near: [] }; cols[c].push(lane); chain.push(lane); }
    chain.push(nodes.get(to)!);
    chain.slice(1).forEach((n, i) => { chain[i].near.push(n); n.near.push(chain[i]); });
    return { pair, from, to, chain };
  });
  const next = new Map<string, Node>();
  for (const { pair, from, to, chain } of chains) { next.set(`${pair.id} ${from}`, chain[1]); next.set(`${pair.id} ${to}`, chain[chain.length - 2]); }
  order(cols);
  // The places on each side from top to bottom as the lines come, so that they do not cross right in front of the box.
  const places = new Map(o.groups.map((g) => {
    const sorted = (side: Port['side']) => [...sides.get(g.id)![side]].map(([tag, ps]) => ({ tag, ps, y: ps.reduce((s, p) => s + middle(next.get(`${p.id} ${g.id}`)!), 0) / ps.length })).sort((a, b) => a.y - b.y);
    const [left, right] = [sorted('left'), sorted('right')];
    const [l, r] = rowsOf(left.map((e) => e.tag), right.map((e) => e.tag));
    nodes.get(g.id)!.h = height(g.id, Math.max(l.length, ...r.map((x) => x + 1), 0));
    return [g.id, [['left', left, l], ['right', right, r]] as const];
  }));
  settle(cols);
  const top = Math.min(0, ...cols.flat().map((n) => n.y));
  const low = Math.max(0, ...cols.flat().map((n) => n.y + n.h));
  const x = (c: number) => c * (BOX_W + gap);

  const spot = new Map<string, [number, number]>();
  const boxes = o.groups.map((g): Box => {
    const n = nodes.get(g.id)!;
    const ports = places.get(g.id)!.flatMap(([side, list, row]) => list.map(({ ps }, i): Port => {
      const y = n.y - top + head(g.id) + 3 + (row[i] + 0.5) * PORT_LINE;
      for (const p of ps) spot.set(`${p.id} ${g.id}`, [x(n.col) + (side === 'right' ? BOX_W : 0), y]);
      return { side, y, words: wordsOf(ps[0]), way: wayAt(ps[0], g.id), state: ps[0].state, pairs: ps.map((p) => p.id) };
    }));
    return { group: g, x: x(n.col), y: n.y - top, h: n.h, name: name.get(g.id)!, lrus: lrus.get(g.id)!, missing: missing.get(g.id)!, ports };
  });

  const lines = chains.map(({ pair, from, to, chain }): Line => {
    const [p0, p1] = [spot.get(`${pair.id} ${from}`)!, spot.get(`${pair.id} ${to}`)!];
    const heads: [boolean, boolean] = [pair.a === from ? pair.back : pair.forth, pair.a === from ? pair.forth : pair.back];
    const fmt = (v: number) => Math.round(v * 10) / 10;
    if (chain[0].col === chain[1].col) {
      const out = p0[0] + Math.min(bulge, 20 + Math.abs(p1[1] - p0[1]) * (count === 1 ? 0.25 : 0.12)) / (count === 1 ? 0.75 : 1);
      return { pair, heads, at: [p0[0] + (out - p0[0]) * 0.75, (p0[1] + p1[1]) / 2], d: `M${fmt(p0[0])} ${fmt(p0[1])}C${fmt(out)} ${fmt(p0[1])} ${fmt(out)} ${fmt(p1[1])} ${fmt(p1[0])} ${fmt(p1[1])}` };
    }
    const stops: [number, number][] = [p0, ...chain.slice(1, -1).flatMap((n): [number, number][] => [[x(n.col), middle(n) - top], [x(n.col) + BOX_W, middle(n) - top]]), p1];
    let d = `M${fmt(p0[0])} ${fmt(p0[1])}`;
    for (let i = 1; i < stops.length; i++) {
      const [[ax, ay], [bx, by]] = [stops[i - 1], stops[i]];
      d += i % 2 ? `C${fmt((ax + bx) / 2)} ${fmt(ay)} ${fmt((ax + bx) / 2)} ${fmt(by)} ${fmt(bx)} ${fmt(by)}` : `L${fmt(bx)} ${fmt(by)}`;
    }
    // Halfway, between two columns.
    const mid = stops.length === 2 ? [p0, p1] : stops.slice(stops.length / 2 - 1, stops.length / 2 + 1);
    return { pair, d, heads, at: [(mid[0][0] + mid[1][0]) / 2, (mid[0][1] + mid[1][1]) / 2] };
  });
  const h = Math.max(low - top, ...boxes.map((b) => b.y + b.h));
  const against = pairs.filter((p) => p.forth && !p.back && col.get(p.b)! <= col.get(p.a)!).length;
  const beside = pairs.filter((p) => col.get(p.b) === col.get(p.a)).length;
  return { d: { boxes, lines, w: count * BOX_W + (count - 1) * gap + (chains.some((c) => c.chain[0].col === count - 1) ? bulge : 0), h }, cost: crossings(cols) + against * 2 + beside + h / 40 + Math.max(0, h - HIGH) / 4 };
}
