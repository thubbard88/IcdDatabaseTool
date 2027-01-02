import type { Chart } from '../../../src/core/blocks/chart/types';

/**
 * Reads a chart back from what is drawn, by the eye of a person who knows the notation: boxes, lines, dots, circles and words,
 * and where they are. It uses no ID and no name of a class that says what a line means, so that it finds a picture that says
 * something else than the record. Names of states are different in a chart that is read.
 */

interface Point { x: number; y: number }
interface Rect extends Point { w: number; h: number }

const num = (e: Element, name: string) => Number(e.getAttribute(name));
const rectOf = (e: Element): Rect => ({ x: num(e, 'x'), y: num(e, 'y'), w: num(e, 'width'), h: num(e, 'height') });
const holds = (a: Rect, b: Rect) => a.x < b.x && a.y < b.y && a.x + a.w > b.x + b.w && a.y + a.h > b.y + b.h;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const pointIn = (r: Rect, q: Point) => q.x > r.x && q.x < r.x + r.w && q.y > r.y && q.y < r.y + r.h;
const onEdge = (r: Rect, q: Point) => {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const [inX, inY] = [q.x > r.x - 0.01 && q.x < r.x + r.w + 0.01, q.y > r.y - 0.01 && q.y < r.y + r.h + 0.01];
  return ((near(q.x, r.x) || near(q.x, r.x + r.w)) && inY) || ((near(q.y, r.y) || near(q.y, r.y + r.h)) && inX);
};

/** Points along a path of straight parts and curves with one control point. */
function pointsOf(d: string): Point[] {
  const n = [...d.matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)].map((x) => Number(x[0]));
  const corners = Array.from({ length: n.length / 2 }, (_, i) => ({ x: n[2 * i], y: n[2 * i + 1] }));
  const at = (u: number): Point => {
    if (d.includes('Q')) {
      const [a, c, b] = corners;
      return { x: (1 - u) ** 2 * a.x + 2 * (1 - u) * u * c.x + u * u * b.x, y: (1 - u) ** 2 * a.y + 2 * (1 - u) * u * c.y + u * u * b.y };
    }
    const i = Math.min(corners.length - 2, Math.floor(u * (corners.length - 1)));
    const f = u * (corners.length - 1) - i;
    return { x: corners[i].x + (corners[i + 1].x - corners[i].x) * f, y: corners[i].y + (corners[i + 1].y - corners[i].y) * f };
  };
  return Array.from({ length: 2001 }, (_, i) => at(i / 2000));
}

const sole = <T>(list: T[], what: string): T => { if (list.length !== 1) throw new Error(`${what}: ${list.length} fit`); return list[0]; };

/** `hard`: what makes a picture say another thing. `soft`: words that lie on something, where there was no better place. */
export function readPicture(svg: Element): { chart: Pick<Chart, 'start' | 'states' | 'transitions'>; hard: string[]; soft: string[] } {
  const [hard, soft]: string[][] = [[], []];
  const states = [...svg.querySelectorAll('.ct-state')].map((e) => ({ id: e.querySelector('.bk-name')!.textContent!, r: rectOf(e.querySelector('.bk-frame')!) }));
  const deepest = (fits: (r: Rect) => boolean) => states.filter((s) => fits(s.r)).sort((a, b) => a.r.w * a.r.h - b.r.w * b.r.h)[0];
  for (const a of states) for (const b of states) if (a !== b && overlaps(a.r, b.r) && !holds(a.r, b.r) && !holds(b.r, a.r)) hard.push(`${a.id} lies on ${b.id}`);

  const lines = [...svg.querySelectorAll('.ct-line')].map((e) => {
    const path = e.querySelector('.ct-stroke')!;
    return { points: pointsOf(path.getAttribute('d')!), dashed: !!e.querySelector('rect.ct-inner'), text: e.querySelector('.bk-name-at text')?.textContent ?? '', words: rectOf(e.querySelector('.bk-name-at rect') ?? path) };
  });
  const circles = [...svg.querySelectorAll('.ct-order')].map((e) => ({ x: num(e.querySelector('circle')!, 'cx'), y: num(e.querySelector('circle')!, 'cy'), order: Number(e.textContent) }));
  const box = (q: Point, half: number): Rect => ({ x: q.x - half, y: q.y - half, w: 2 * half, h: 2 * half });
  const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

  const taken = new Set<object>();
  const transitions = lines.map((line, i) => {
    const { points, text } = line;
    const [first, last] = [points[0], points.at(-1)!];
    const from = sole(states.filter((s) => onEdge(s.r, first)), `the start of line ${i}`);
    const to = sole(states.filter((s) => onEdge(s.r, last)), `the end of line ${i}`);
    const goesIn = pointIn(from.r, points[10]);
    const comesFromInside = pointIn(to.r, points.at(-11)!);
    const inner = goesIn;
    if (inner !== line.dashed) hard.push(`${from.id} to ${to.id}: the look and the side of the edge do not agree`);
    if (inner && !holds(from.r, to.r)) hard.push(`${from.id} to ${to.id}: starts inside and ends elsewhere`);
    if (comesFromInside && !holds(to.r, from.r)) hard.push(`${from.id} to ${to.id}: ends from inside and starts elsewhere`);
    if (!inner && holds(from.r, to.r)) hard.push(`${from.id} to ${to.id}: an inner one that starts outside`);
    const own = circles.filter((c) => points.some((q) => far(q, c) < 0.8)).sort((a, b) => far(a, first) - far(b, first))[0];
    if (own) taken.add(own);
    const condition = /^(?:inner )?\[(.*)\]$/.exec(text)?.[1];
    if (condition === undefined && !/^(inner )?always true$/.test(text)) hard.push(`${from.id} to ${to.id}: no words`);
    if (/^inner /.test(text) !== inner) hard.push(`${from.id} to ${to.id}: the word inner is wrong`);
    return { id: `T${i}`, from: from.id, to: to.id, order: own?.order ?? 1, numbered: !!own, inner, ...(condition !== undefined && { condition }) };
  });
  if (taken.size !== circles.length) hard.push('a number belongs to no line, or two lines have one');
  // A missing number is only right where there is one of a sort.
  for (const t of transitions) if (!t.numbered && transitions.some((x) => x !== t && x.from === t.from && x.inner === t.inner)) hard.push(`${t.from} to ${t.to} has no number`);
  // No two lines lie on each other.
  for (const [i, a] of lines.entries()) for (const [k, b] of lines.entries()) {
    if (i >= k) continue;
    const [pa, pb] = [a, b].map((l) => l.points.filter((_q, n) => n % 20 === 0));
    const long = far(pa[0], pa.at(-1)!) / pa.length;
    const shared = pa.filter((q) => pb.some((o) => far(o, q) < 3)).length * long;
    if (shared > 40) hard.push(`${transitions[i].from} to ${transitions[i].to} and ${transitions[k].from} to ${transitions[k].to} lie on each other`);
  }

  const tips = lines.map((line) => box(line.points.at(-1)!, 3));
  for (const [i, a] of circles.entries()) {
    for (const [k, b] of circles.entries()) if (i < k && far(a, b) < 16) hard.push(`numbers ${a.order} and ${b.order} lie on each other`);
    if (tips.some((t) => overlaps(box(a, 7), t))) hard.push(`number ${a.order} lies on an arrowhead`);
  }
  for (const [i, { words, text }] of lines.entries()) {
    for (const s of states) {
      const inside = pointIn(s.r, words) && pointIn(s.r, { x: words.x + words.w, y: words.y + words.h });
      if (overlaps(words, s.r) && !(inside && states.some((x) => holds(s.r, x.r)))) soft.push(`"${text}" lies on the edge of ${s.id}`);
    }
    const mark = svg.querySelectorAll('.ct-line')[i].querySelector('.bk-finding');
    const said = mark && { x: num(mark, 'x') - 25, y: num(mark, 'y') - 9, w: 50, h: 11 };
    for (const other of lines) if (said && overlaps(said, other.words)) soft.push(`a finding lies on "${other.text}"`);
    const middle = { x: words.x + words.w / 2, y: words.y + words.h / 2 };
    const room = deepest((r) => pointIn(r, middle))?.id;
    if (text && !lines[i].points.some((q) => deepest((r) => pointIn(r, q))?.id === room)) soft.push(`"${text}" stands in ${room ?? 'no state'}, where its line is not`);
    for (const c of circles) if (overlaps(words, box(c, 7))) soft.push(`"${text}" lies on a number`);
    for (const [k, other] of lines.entries()) if (i < k && overlaps(words, other.words)) soft.push(`"${text}" lies on "${other.text}"`);
  }

  const starts = new Map<string | undefined, string>();
  for (const dot of svg.querySelectorAll('.ct-dot')) {
    const at = { x: num(dot.querySelector('circle')!, 'cx'), y: num(dot.querySelector('circle')!, 'cy') };
    const end = pointsOf(dot.querySelector('path')!.getAttribute('d')!).at(-1)!;
    starts.set(deepest((r) => pointIn(r, at))?.id, sole(states.filter((s) => onEdge(s.r, end)), 'the end of a dot').id);
  }
  return {
    hard, soft,
    chart: {
      start: starts.get(undefined),
      states: states.map(({ id, r }) => ({ id, name: id, outer: deepest((o) => holds(o, r))?.id, start: starts.get(id) })),
      transitions: transitions.map(({ numbered: _n, inner: _i, ...t }) => t),
    },
  };
}
