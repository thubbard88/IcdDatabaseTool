import { blockById } from '../../../../core/blocks/find';
import { same } from '../../../../core/diff';
import type { ChartState, LogicElement as Element, Project, SoftwareBlock } from '../../../../core/model/types';
import { drawChart, type ChartDrawing, type DrawnState, type DrawnTransition } from '../../chart/layout';
import { drawLogic, placesOf, sizesOf, type LogicDrawing, type Size } from '../../logic/drawing';
import type { Mark } from './mark';

/**
 * Inside a chart or a logic block, in several versions (issue 463). No React. As for blocks: everything of all versions gets
 * one place, and each version is drawn with those places, by the drawing of its own editor.
 */

export type Kind = 'chart' | 'logic';

export function kindInside(versions: Project[], id: string): Kind | undefined {
  const kind = versions.map((p) => blockById(p, id)?.kind).find(Boolean);
  return kind === 'chart' || kind === 'logic' ? kind : undefined;
}

const byId = <T extends { id: string }>(list: T[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]));

/** The lines of a logic block: by the ID that they are drawn with, what they come from. */
function linesOfBlock(b: SoftwareBlock | undefined): Map<string, string> {
  return new Map([
    ...(b?.logic?.elements ?? []).flatMap((e) => Object.entries(e.from ?? {}).map(([at, from]) => [`${e.id}.${at}`, from] as const)),
    ...(b?.ports ?? []).flatMap((x) => (x.direction === 'out' && x.from !== undefined ? [[x.id, x.from] as const] : [])),
  ]);
}

/** The IDs of the lines inside a logic block. */
export const linesInside = (p: Project, id: string) => new Set(linesOfBlock(blockById(p, id)).keys());

/** By the ID of a state, a transition, an element or a port, and "line " and the line. */
export function insideMarks(before: Project, version: Project, id: string): Map<string, Mark> {
  const out = new Map<string, Mark>();
  const put = (key: string, change: Mark['change'], word: string = change) => out.set(key, { change, word });
  const [a, b] = [blockById(before, id), blockById(version, id)];
  const compare = <T extends { id: string }>(was: T[] | undefined, is: T[] | undefined, own: (x: T) => unknown) => {
    const [x, y] = [byId(was), byId(is)];
    for (const [key, now] of y) { const old = x.get(key); if (!old) put(key, 'new'); else if (!same(own(old), own(now))) put(key, 'changed'); }
    for (const key of x.keys()) if (!y.has(key)) put(key, 'removed');
  };
  compare(a?.chart?.states, b?.chart?.states, (s) => s);
  compare(a?.chart?.transitions, b?.chart?.transitions, (t) => t);
  // The dot says which state is the first: where it moves, the state that it leads to now says so.
  const first = b?.chart?.start;
  if (a?.chart && first !== undefined && a.chart.start !== first && !out.has(first)) put(first, 'changed', 'first now');
  compare<Element>(a?.logic?.elements, b?.logic?.elements, ({ from: _, ...e }) => e as Element);
  if (b?.logic || a?.logic) {
    compare(a?.ports, b?.ports, ({ from: _f, calls: _c, delayed: _d, rateChange: _r, ...x }) => x as SoftwareBlock['ports'][number]);
    const [x, y] = [linesOfBlock(a), linesOfBlock(b)];
    for (const [key, from] of y) { if (!x.has(key)) put(`line ${key}`, 'new'); else if (x.get(key) !== from) put(`line ${key}`, 'changed'); }
    for (const key of x.keys()) if (!y.has(key)) put(`line ${key}`, 'removed');
  }
  return out;
}

const withBlock = (p: Project, block: SoftwareBlock, at: Record<string, { x: number; y: number }>): Project => ({
  ...p, blocks: [...(p.blocks ?? []).filter((x) => x.id !== block.id), block] as Project['blocks'], blockPlaces: [{ id: block.id, at }],
});

/** The stored places of all that is inside, the first version that has one. */
function storedAt(places: Project[], id: string) {
  const out: Record<string, { x: number; y: number }> = {};
  for (const p of places) for (const [key, at] of Object.entries(p.blockPlaces?.find((x) => x.id === id)?.at ?? {})) out[key] ??= at;
  return out;
}

/** All of a list from all versions, by `key`, the first that has each. */
function all<T>(lists: (T[] | undefined)[], key: (x: T) => string): T[] {
  const out = new Map<string, T>();
  for (const list of lists) for (const x of list ?? []) if (!out.has(key(x))) out.set(key(x), x);
  return [...out.values()];
}

const transitionKey = (t: DrawnTransition['t']) => `${t.id} ${t.from} ${t.to}`;
const longest = (a: string, b: string) => (b.length > a.length ? b : a);

/** `versions` in the order in which their names and places count. */
function chartUnion(versions: Project[], id: string, places: Project[]): ChartDrawing | undefined {
  const blocks = versions.flatMap((p) => blockById(p, id) ?? []);
  if (!blocks.length) return undefined;
  const states = all<ChartState>(blocks.map((b) => b.chart?.states), (s) => s.id).map((s): ChartState => {
    const each = blocks.flatMap((b) => b.chart?.states.find((x) => x.id === s.id) ?? []);
    // Room for the longest name and for all actions that any version has.
    const acts = (when: 'entry' | 'during' | 'exit') => all(each.map((x) => x[when]), (a) => `${a.port}=${a.value}`);
    return { ...s, name: each.map((x) => x.name).reduce(longest), entry: acts('entry'), during: acts('during'), exit: acts('exit') };
  });
  const transitions = all(blocks.map((b) => b.chart?.transitions), transitionKey);
  const block: SoftwareBlock = { ...blocks[0], ports: all(blocks.map((b) => b.ports), (x) => x.id), chart: { start: blocks[0].chart?.start, states, transitions } };
  // One ID for each that is drawn, as a transition can join other states in another version.
  block.chart!.transitions = transitions.map((t, i) => ({ ...t, id: `${t.id}~${i}` }));
  const d = drawChart(withBlock(versions[0], block, storedAt(places, id)), block);
  return { ...d, transitions: d.transitions.map((x) => ({ ...x, t: { ...x.t, id: x.t.id.replace(/~\d+$/, '') } })) };
}

function chartIn(union: ChartDrawing, p: Project, id: string): ChartDrawing {
  const block = blockById(p, id);
  if (!block?.chart) return { ...union, states: [], transitions: [], dots: [] };
  const own = drawChart(p, block);
  const at = new Map(union.states.map((s) => [s.id, s]));
  const ways = new Map(union.transitions.map((x) => [transitionKey(x.t), x]));
  const states = own.states.map((s): DrawnState => { const u = at.get(s.id); return u ? { ...s, x: u.x, y: u.y, w: u.w, h: u.h } : s; });
  const transitions = own.transitions.map((x): DrawnTransition => {
    const u = ways.get(transitionKey(x.t));
    return u ? { ...x, d: u.d, from: u.from, to: u.to, orderAt: u.orderAt, labelAt: u.labelAt } : x;
  });
  const dots = own.dots.flatMap((dot) => {
    const start = dot.container === undefined ? block.chart!.start : block.chart!.states.find((s) => s.id === dot.container)?.start;
    const to = states.find((s) => s.id === start);
    if (!to) return [];
    const y = to.y + Math.min(18, to.h / 2);
    return [{ ...dot, at: { x: to.x - 26, y: y - 10 }, to: { x: to.x, y } }];
  });
  return { ...own, states, transitions, dots, bounds: union.bounds };
}

export interface ChartPicture { kind: 'chart'; bounds: ChartDrawing['bounds']; drawing: (version: number, before?: number) => ChartDrawing }
export interface LogicPicture { kind: 'logic'; bounds: LogicDrawing['bounds']; drawing: (version: number, before?: number) => LogicDrawing }

/** What only `before` has is drawn too, where it was, to be marked as removed. */
function withGone<T extends { id: string }>(now: T[], was: T[]): T[] {
  const there = new Set(now.map((x) => x.id));
  return [...now, ...was.filter((x) => !there.has(x.id))];
}

export function chartPicture(versions: Project[], id: string, places: Project[]): ChartPicture {
  const union = chartUnion([...places, ...versions], id, places) ?? { states: [], transitions: [], dots: [], places: {}, leftOut: [], bounds: { x: 0, y: 0, w: 240, h: 120 } };
  const kept = new Map<number, ChartDrawing>();
  const drawn = (i: number) => kept.get(i) ?? kept.set(i, chartIn(union, versions[i], id)).get(i)!;
  // Room for the words of a mark above the highest state.
  const bounds = { ...union.bounds, y: union.bounds.y - 24, h: union.bounds.h + 24 };
  return {
    kind: 'chart', bounds,
    drawing: (version, before) => {
      const d = drawn(version);
      if (before === undefined || before === version) return { ...d, bounds };
      const was = drawn(before);
      return { ...d, bounds, states: withGone(d.states, was.states), transitions: withGone(d.transitions, was.transitions) };
    },
  };
}

/** A route whose last point is moved up or down to where its port stands. Routes end with a level piece. */
function endAt(points: LogicDrawing['lines'][number]['points'], y: number | undefined) {
  const [before, last] = points.slice(-2);
  if (y === undefined || !before || last.y === y) return points;
  if (points.length > 2) return [...points.slice(0, -2), { x: before.x, y }, { x: last.x, y }];
  const x = (before.x + last.x) / 2;
  return [before, { x, y: before.y }, { x, y }, { x: last.x, y }];
}

export function logicPicture(versions: Project[], id: string, places: Project[]): LogicPicture {
  const first = [...places, ...versions];
  const blocks = first.flatMap((p) => blockById(p, id) ?? []);
  const ports = all(blocks.map((b) => b.ports), (x) => x.id);
  // The element with the most in ports takes the most room.
  const elements = all<Element>(blocks.map((b) => b.logic?.elements), (e) => e.id).map((e) => blocks
    .flatMap((b) => b.logic?.elements.find((x) => x.id === e.id) ?? [])
    .reduce((most, x) => (Object.keys(x.from ?? {}).length > Object.keys(most.from ?? {}).length ? x : most), e));
  // An element has one size too, or a longer number in one version would move where its line begins.
  const least = new Map<string, Size>();
  for (const p of first) { const b = blockById(p, id); if (b) for (const [e, s] of sizesOf(p, b)) { const had = least.get(e); least.set(e, { width: Math.max(s.width, had?.width ?? 0), height: Math.max(s.height, had?.height ?? 0) }); } }
  const show = { types: false, least };
  const whole: SoftwareBlock = { ...blocks[0], ports, logic: { elements } };
  const union = drawLogic(withBlock(first[0], whole, storedAt(places, id)), whole, show);
  const at = placesOf(union);
  const edgeAt = new Map(union.edges.map((e) => [e.id, e]));
  const kept = new Map<number, LogicDrawing>();
  const drawn = (i: number): LogicDrawing => {
    let found = kept.get(i);
    if (found) return found;
    const block = blockById(versions[i], id);
    if (!block) found = { ...union, elements: [], edges: [], lines: [], dots: [] };
    else {
      // With the ports of all versions, so that none of this one stands elsewhere for want of another.
      const held = new Set(block.ports.map((x) => x.id));
      const filled: SoftwareBlock = { ...block, ports: ports.map((x) => block.ports.find((y) => y.id === x.id) ?? { ...x, from: undefined }) };
      const d = drawLogic(withBlock(versions[i], filled, at), filled, show, at, union.arrangement);
      // A port stands where it stands in all versions, and its lines end there.
      const portY = (port: string) => edgeAt.get(port)?.y;
      const lines = d.lines.map((l) => {
        const from = [...endAt([...l.points].reverse(), portY(l.from))].reverse();
        return { ...l, points: endAt(from, portY(l.id)), clean: l.clean && portY(l.from) === undefined && portY(l.id) === undefined };
      });
      found = { ...d, lines, edges: d.edges.filter((e) => held.has(e.id)).map((e) => ({ ...e, x: edgeAt.get(e.id)?.x ?? e.x, y: edgeAt.get(e.id)?.y ?? e.y })) };
    }
    kept.set(i, found);
    return found;
  };
  const bounds = { ...union.bounds, y: union.bounds.y - 24, h: union.bounds.h + 24 };
  return {
    kind: 'logic', bounds,
    drawing: (version, before) => {
      const d = drawn(version);
      if (before === undefined || before === version) return { ...d, bounds };
      const was = drawn(before);
      return { ...d, bounds, elements: withGone(d.elements, was.elements), edges: withGone(d.edges, was.edges), lines: withGone(d.lines, was.lines) };
    },
  };
}
