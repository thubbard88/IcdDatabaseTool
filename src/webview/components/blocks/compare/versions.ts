import { arrange, type Arrangement, type Diagram as ToArrange, type Point } from '../../../../core/blocks/arrange';
import { portOffset } from '../../../../core/blocks/arrange/sizes';
import { dotsOf } from '../../../../core/blocks/arrange/trunk';
import { blockById, blockOfPort, blocksOf, childrenOf, linesOf, portById, type BlockLine } from '../../../../core/blocks/find';
import { same } from '../../../../core/diff';
import type { BlockPlaces, BlockPort, Project, SoftwareBlock } from '../../../../core/model/types';
import { icdNames, rateWord } from '../../../../core/blocks/binding';
import { PORT_WIDTH } from '../../../../core/blocks/arrange/sizes';
import { cut, draw, edgeNames, NAME, type DrawnBox, type DrawnLine, type Drawing } from '../drawing';
import { insideMarks, kindInside } from './inside';
import type { Change, Mark } from './mark';

/**
 * Several versions of the blocks in one picture (issue 463). No React. All blocks and lines of all versions are arranged
 * once, with the stored places as fixed, and every version is drawn from that one arrangement. So a block and a line stand at
 * the same place in each, and a move is never a change.
 */

/** The blocks at the top, which are inside no parent. */
export const TOP = '';

export type { Change, Mark };

const lineKey = (l: BlockLine) => (l.call ? `${l.from}>${l.to}` : `${l.to}<${l.from}`);
const idIn = (parent: string) => (parent === TOP ? undefined : parent);
const inside = (p: Project, parent: string) => childrenOf(p, idIn(parent));
const linesIn = (p: Project, parent: string): BlockLine[] => (parent === TOP ? [] : linesOf(p, parent));

/** Without what is said by a line of it: where a port is fed from, and the marks on that line. Without a line, as at a port of a program, the marks are its own. */
const bare = ({ from, calls: _c, delayed, rateChange, ...x }: BlockPort) => (from === undefined ? { ...x, delayed, rateChange } : x);
/** The lines to the out ports of a block lie inside it. */
const outOf = (b: SoftwareBlock) => b.ports.flatMap((x) => (x.direction === 'out' && x.from !== undefined ? [[x.id, x.from, x.delayed, x.rateChange]] : []));
/** What is the same where one of the two has a line and the other has none. */
const ownDiffers = (x: BlockPort, y: BlockPort) => !same(bare(x.from === undefined && y.from === undefined ? x : { ...x, from: '' }), bare(x.from === undefined && y.from === undefined ? y : { ...y, from: '' }));
/** Whether a block differs in what is not said by a line of it. */
const blockDiffers = ({ ports: p, ...a }: SoftwareBlock, { ports: q, ...b }: SoftwareBlock) => !same(a, b) || p.length !== q.length || p.some((x, i) => x.id !== q[i].id || ownDiffers(x, q[i]));
const lineOf = (p: Project, l: BlockLine) => {
  const port = portById(p, l.id);
  return [l.from, l.to, port?.delayed ?? false, port?.rateChange ?? false];
};

/** Whether anything inside a block differs, however deep. Ends also where a block is inside itself. */
function insideDiffers(a: Project, b: Project, id: string, seen = new Set<string>()): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  const [x, y] = [childrenOf(a, id), childrenOf(b, id)];
  if (x.length !== y.length) return true;
  return x.some((c) => { const d = blockById(b, c.id); return !d || d.parent !== id || !same(c, d) || insideDiffers(a, b, c.id, seen); });
}

const typesOf = (b: SoftwareBlock) => new Set(JSON.stringify(b.ports).match(/ICD-BTY-\d+(?=")/g) ?? []);
const typeChanged = (a: Project, b: Project, block: SoftwareBlock) => [...typesOf(block)].some((id) => !same(a.blockTypes?.find((t) => t.id === id), b.blockTypes?.find((t) => t.id === id)));

/**
 * What is new, removed and changed in `version` against `before`, in what is inside one parent. By the ID of a block, of a
 * port of the parent, and of a line, which is the ID of the port that it feeds.
 */
export function marksIn(before: Project, version: Project, parent: string): Map<string, Mark> {
  if (parent !== TOP && kindInside([version, before], parent)) return insideMarks(before, version, parent);
  const out = new Map<string, Mark>();
  const put = (id: string, change: Change, word: string = change) => out.set(id, { change, word });
  const nameOf = (id: string | undefined) => (id === undefined ? 'the top' : blockById(version, id)?.name ?? blockById(before, id)?.name ?? 'a block that is gone');
  for (const b of inside(version, parent)) {
    const a = blockById(before, b.id);
    if (!a) put(b.id, 'new');
    else if (a.parent !== b.parent) put(b.id, 'new', `moved from ${nameOf(a.parent)}`);
    else if (blockDiffers(a, b) || typeChanged(before, version, b)) put(b.id, 'changed');
    else if (insideDiffers(before, version, b.id) || !same(outOf(a), outOf(b))) put(b.id, 'changed', 'changed inside');
  }
  for (const a of inside(before, parent)) {
    const b = blockById(version, a.id);
    if (!b) put(a.id, 'removed');
    else if (b.parent !== a.parent) put(a.id, 'removed', `moved to ${nameOf(b.parent)}`);
  }
  if (parent !== TOP) {
    const [was, is] = [before, version].map((p) => new Map((blockById(p, parent)?.ports ?? []).map((x) => [x.id, x] as const)));
    for (const [id, x] of is) { const y = was.get(id); if (!y) put(id, 'new'); else if (ownDiffers(x, y)) put(id, 'changed'); }
    for (const id of was.keys()) if (!is.has(id)) put(id, 'removed');
  }
  const [was, is] = [before, version].map((p) => new Map(linesIn(p, parent).map((l) => [l.id, { l, p }] as const)));
  for (const [id, x] of is) {
    const y = was.get(id);
    // A port that is new or gone says so itself, and its line is marked too.
    if (!y) put(`line ${id}`, 'new');
    else if (!same(lineOf(x.p, x.l), lineOf(y.p, y.l))) put(`line ${id}`, 'changed');
  }
  for (const id of was.keys()) if (!is.has(id)) put(`line ${id}`, 'removed');
  return out;
}

/** The parents, charts and logic blocks, and the top, inside which two versions differ. */
export function changedParents(versions: Project[]): string[] {
  const all = new Set<string>([TOP]);
  for (const p of versions) for (const b of blocksOf(p)) {
    if (b.parent !== undefined || childrenOf(p, b.id).length) all.add(b.parent ?? TOP);
    if (b.kind === 'chart' || b.kind === 'logic') all.add(b.id);
  }
  const [first, ...more] = versions;
  return [...all].filter((parent) => more.some((p) => marksIn(first, p, parent).size > 0)).sort((a, b) => depth(versions, a) - depth(versions, b) || (a < b ? -1 : 1));
}
function depth(versions: Project[], id: string): number {
  const seen = new Set<string>();
  let at: string | undefined = id === TOP ? undefined : id;
  while (at !== undefined && !seen.has(at)) { seen.add(at); at = versions.map((p) => blockById(p, at!)).find(Boolean)?.parent; }
  return seen.size;
}

const longer = (a: string, b: string) => (b.length > a.length ? b : a);
/** One version of a parent that has its blocks and ports from all of them, the first that has each first. Each has the longest name that any version gives it, so that there is room for all. */
function unionOf(versions: Project[], parent: string): Project {
  const blocks = new Map<string, SoftwareBlock>();
  const take = (b: SoftwareBlock) => {
    const had = blocks.get(b.id);
    if (!had) { blocks.set(b.id, { ...b, ports: [...b.ports] }); return; }
    had.name = longer(had.name, b.name);
    const at = new Map(had.ports.map((x, i) => [x.id, i]));
    for (const x of b.ports) {
      const i = at.get(x.id);
      if (i === undefined) had.ports.push(x);
      else if (x.name.length > had.ports[i].name.length) had.ports[i] = { ...had.ports[i], name: x.name };
    }
  };
  // With its ports from every version, also one in which it stands in another parent: the result can have both.
  const here = new Set(versions.flatMap((p) => inside(p, parent).map((b) => b.id)));
  for (const p of versions) {
    for (const id of here) { const b = blockById(p, id); if (b) take(b); }
    const own = idIn(parent) && blockById(p, parent);
    if (own) take(own);
  }
  // No lines here: they are arranged apart, as one port can be fed from two places in two versions.
  const bare = [...blocks.values()].map((b) => ({ ...b, parent: b.id === idIn(parent) ? undefined : idIn(parent), ports: b.ports.map(({ from: _f, calls: _c, ...x }) => x) }));
  return { ...versions[0], blocks: bare.sort((a, b) => (a.id < b.id ? -1 : 1)) as Project['blocks'], blockPlaces: undefined };
}

interface Rect { x: number; y: number; w: number; h: number }
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export interface Picture {
  parent: string;
  /** One for all versions, so that nothing shifts when another one is shown. */
  bounds: Drawing['bounds'];
  /** Of the version with this index, with what only `before` has drawn in, where `before` is given. */
  drawing: (version: number, before?: number) => Drawing;
}

/**
 * `places` holds the versions whose stored places count, the first that has one for a block. Every drawing of the picture is
 * made when it is first asked for, and the ways of the lines only once, here.
 */
export function pictureOf(versions: Project[], parent: string, places: Project[]): Picture {
  const union = unionOf(versions, parent);
  const sized = draw(union, idIn(parent));
  const size = new Map(sized.boxes.map((b) => [b.id, b]));

  // Places that a person chose. One that would lie on another is left to the arrangement.
  const fixed = new Map<string, Point>();
  const taken: Rect[] = [];
  for (const p of places) {
    const at = p.blockPlaces?.find((x) => x.id === parent)?.at;
    for (const [id, place] of Object.entries(at ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
      const box = size.get(id);
      if (!box || fixed.has(id) || !Number.isFinite(place.x) || !Number.isFinite(place.y)) continue;
      const rect = { x: place.x, y: place.y, w: box.width, h: box.height };
      if (taken.some((t) => overlaps(t, rect))) continue;
      taken.push(rect);
      fixed.set(id, { x: place.x, y: place.y });
    }
  }

  const own = idIn(parent) ? union.blocks!.find((b) => b.id === parent) : undefined;
  const ref = (id: string) => {
    const owner = blockOfPort(id);
    return owner !== undefined && owner === own?.id ? { port: id } : { block: owner ?? '', port: id };
  };
  /** Every line of every version, by what it joins. */
  const ids = new Map<string, { id: string; line: BlockLine; delayed: boolean }>();
  const used = new Set<string>();
  for (const p of versions) for (const line of linesIn(p, parent)) {
    const key = lineKey(line);
    if (ids.has(key)) continue;
    let id = line.id;
    for (let n = 2; used.has(id); n += 1) id = `${line.id}~${n}`;
    used.add(id);
    ids.set(key, { id, line, delayed: !line.call && portById(p, line.to)?.delayed === true });
  }
  const ports = (direction: 'in' | 'out') => (own?.ports ?? []).filter((x) => x.direction === direction).map((x) => x.id);
  const given: ToArrange = {
    blocks: sized.boxes.map((b) => ({
      id: b.id, width: b.width, height: b.height, inPorts: b.ports.filter((x) => !x.out).map((x) => x.id), outPorts: b.ports.filter((x) => x.out).map((x) => x.id),
      ...(fixed.has(b.id) ? { place: fixed.get(b.id) } : {}),
    })),
    lines: [...ids.values()].map(({ id, line, delayed }) => ({ id, from: ref(line.from), to: ref(line.to), delayed })),
    inPorts: ports('in'),
    outPorts: ports('out'),
  };
  const at: Arrangement = arrange(given);

  const boxAt = new Map(at.blocks.map((b) => [b.id, b]));
  const edgeAt = new Map([...at.inPorts, ...at.outPorts].map((x) => [x.id, x]));
  const routes = new Map(at.lines.map((l) => [l.id, l]));
  const routeOf = (line: BlockLine) => routes.get(ids.get(lineKey(line))?.id ?? '');
  const storedAt: BlockPlaces[] = parent === TOP ? [] : [{ id: parent, at: Object.fromEntries(at.blocks.map((b) => [b.id, { x: b.x, y: b.y }])) }];

  const kept = new Map<number, Drawing>();
  const drawn = (i: number): Drawing => {
    let found = kept.get(i);
    if (found) return found;
    const p = versions[i];
    const lines = linesIn(p, parent).flatMap((l) => { const route = routeOf(l); return route ? [{ id: l.id, points: route.points, clean: route.clean }] : []; });
    // Handed the ways of the one arrangement, so that they are not looked for again where nothing came near.
    const previous: Arrangement = { ...at, blocks: at.blocks, lines, trunks: [] };
    const d = draw({ ...p, blockPlaces: storedAt }, idIn(parent), previous);
    const boxes = d.boxes.flatMap((b): DrawnBox[] => {
      const place = boxAt.get(b.id);
      const union = size.get(b.id);
      if (!place || !union) return [];
      const y = new Map(union.ports.map((x) => [x.id, x.y]));
      return [{ ...b, x: place.x, y: place.y, width: union.width, height: union.height, ports: b.ports.map((x) => ({ ...x, x: x.out ? union.width : 0, y: y.get(x.id) ?? portOffset(union.height, 0, 1) })) }];
    });
    const edges = d.edges.map((e) => { const x = edgeAt.get(e.id); return x ? { ...e, x: x.x, y: x.y } : e; });
    const here = new Map(linesIn(p, parent).map((l) => [l.id, l]));
    const ways: DrawnLine[] = d.lines.map((l) => {
      const route = routeOf(here.get(l.id)!);
      return route ? { ...l, points: route.points, clean: route.clean } : l;
    });
    const trunks = new Map<string, Point[][]>();
    for (const l of ways) if (l.clean) trunks.set(l.from, [...(trunks.get(l.from) ?? []), l.points]);
    found = { ...d, boxes, edges, lines: ways, dots: [...trunks.values()].flatMap(dotsOf) };
    kept.set(i, found);
    return found;
  };

  // A port of a program also has the names that it has in the ICD, in some versions.
  const beside = versions.flatMap((p) => { const b = own && blockById(p, own.id); return b ? b.ports.map((x) => PORT_WIDTH + edgeNames({ short: cut(x.name, NAME), ...(b.parent === undefined ? { icd: icdNames(p, x), word: rateWord(p, x.id) } : {}) } as Drawing['edges'][number])) : []; });
  const far = beside.reduce((a, b) => Math.max(a, b), 106) + 24;
  const xs = [...at.blocks.flatMap((b) => [b.x, b.x + b.width]), ...[...at.inPorts, ...at.outPorts].flatMap((x) => [x.x - far, x.x + far]), ...at.lines.flatMap((l) => l.points.map((x) => x.x))];
  const ys = [...at.blocks.flatMap((b) => [b.y - MARK_ROOM, b.y + b.height]), ...[...at.inPorts, ...at.outPorts].flatMap((x) => [x.y - MARK_ROOM, x.y + 12]), ...at.lines.flatMap((l) => l.points.map((x) => x.y))];
  const least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), list[0] ?? 0);
  const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), list[0] ?? 0);
  const [x, y] = [least(xs) - 24, least(ys) - 24];

  return {
    parent,
    bounds: { x, y, w: most(xs) + 24 - x, h: most(ys) + 24 - y },
    drawing: (version, before) => {
      const d = drawn(version);
      if (before === undefined || before === version) return d;
      const was = drawn(before);
      // What only the version before has: drawn where it was, to be marked as removed.
      const [boxes, lines, edges] = [new Set(d.boxes.map((b) => b.id)), new Set(d.lines.map((l) => l.id)), new Set(d.edges.map((e) => e.id))];
      return { ...d, boxes: [...d.boxes, ...was.boxes.filter((b) => !boxes.has(b.id))], lines: [...d.lines, ...was.lines.filter((l) => !lines.has(l.id))], edges: [...d.edges, ...was.edges.filter((e) => !edges.has(e.id))] };
    },
  };
}

/** Room above the highest block for the words of a mark. */
export const MARK_ROOM = 22;
