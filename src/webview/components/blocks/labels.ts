import { PORT_HEIGHT, PORT_WIDTH } from '../../../core/blocks/arrange/sizes';
import type { Point } from '../../../core/blocks/arrange';
import { cut, LINE_CHAR, LINE_NAME, type Drawing, type DrawnLine } from './drawing';
import { repeats, type Marks } from './findings';

/**
 * Where the words of each line stand: its name near the producer, and its small boxes in front of the port that it feeds.
 * No name lies on a block or on other words, and none lies where a line of another signal runs along it, as it would be read
 * as the name of that one. Where there is no such place, the name is not written until the line is selected. A small box is
 * always shown.
 */

export interface Words { text: string; x: number; y: number; width: number }
export interface Placed {
  /** The signal name, with the type where types are shown. `shown`: it has a free place. */
  name?: Words & { shown: boolean };
  /** The small boxes: delay, hold or sample, types that differ, a finding. One with all words, or one each where that has no room. */
  boxes: (Words & { warn: boolean })[];
}

interface Rect { x: number; y: number; w: number; h: number }
const HEIGHT = 14;
const CELL = 200;
/** A line of another signal that is nearer to words than this could be taken for theirs. */
const NEAR = 2;

/** A piece of a line. `from` is the port that the line comes from: its lines carry one signal. */
interface Run extends Rect { line: string; from: string; level: boolean }

/** What is taken, in squares of the plane, so that a large diagram is not looked through for each word. */
class Taken<T extends Rect = Rect> {
  private cells = new Map<string, T[]>();
  private *keys(r: Rect) {
    for (let i = Math.floor(r.x / CELL); i <= Math.floor((r.x + r.w) / CELL); i++)
      for (let j = Math.floor(r.y / CELL); j <= Math.floor((r.y + r.h) / CELL); j++) yield `${i} ${j}`;
  }
  add(r: T) { for (const k of this.keys(r)) { const at = this.cells.get(k); if (at) at.push(r); else this.cells.set(k, [r]); } }
  free(r: Rect, counts: (o: T) => boolean = () => true): boolean {
    for (const k of this.keys(r)) if (this.cells.get(k)?.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h && counts(o))) return false;
    return true;
  }
}

type Piece = [Point, Point];
const piecesOf = (line: DrawnLine): Piece[] => line.points.slice(1).map((b, i) => [line.points[i], b]).filter(([a, b]) => a.x !== b.x || a.y !== b.y) as Piece[];
const level = ([a, b]: Piece) => a.y === b.y;

/** The places for a name, the best first: along the line from the producer on, above it before below. `x`, `y` is the left upper corner. */
function namePlaces(pieces: Piece[], width: number): Point[] {
  return pieces.flatMap((piece) => {
    const [a, b] = piece;
    if (level(piece)) {
      const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      const xs = [a.x <= b.x ? left + 6 : right - width - 6, (left + right - width) / 2, a.x <= b.x ? right - width - 12 : left + 12];
      return xs.flatMap((x) => [{ x, y: a.y - HEIGHT - 1 }, { x, y: a.y + 2 }]);
    }
    return [0.5, 0.25, 0.75, 0.1, 0.9].flatMap((part) => {
      const y = a.y + (b.y - a.y) * part - HEIGHT / 2;
      return [{ x: a.x + 5, y }, { x: a.x - width - 5, y }];
    });
  });
}

/** The places for a small box: on the line, first just before the port, or else `beside` a level piece, just above or below it. */
function boxPlaces(pieces: Piece[], width: number, beside = false): Point[] {
  return [...pieces].reverse().flatMap((piece) => {
    const [a, b] = piece;
    if (!level(piece)) return beside ? [] : [0.5, 0.75, 0.25].map((part) => ({ x: a.x - width / 2, y: a.y + (b.y - a.y) * part - HEIGHT / 2 }));
    const way = b.x >= a.x ? 1 : -1;
    return (beside ? [-HEIGHT - 1, HEIGHT + 1] : [0]).flatMap((off) => [10, 10 + width, 10 + 2 * width].map((back) => ({ x: way > 0 ? b.x - back - width : b.x + back, y: b.y - HEIGHT / 2 + off })));
  });
}

export function placeLabels(d: Drawing, types: boolean, findings: Marks): Map<string, Placed> {
  const taken = new Taken();
  for (const b of d.boxes) taken.add({ x: b.x, y: b.y, w: b.width, h: b.height });
  for (const e of d.edges) {
    const w = PORT_WIDTH + e.short.length * 7.5 + 6;
    taken.add({ x: e.out ? e.x : e.x - w, y: e.y - PORT_HEIGHT / 2, w, h: PORT_HEIGHT });
  }
  const out = new Map<string, Placed>(d.lines.map((l) => [l.id, { boxes: [] }]));
  const place = (words: Words) => taken.add({ x: words.x, y: words.y, w: words.width, h: HEIGHT });
  const free = (at: Point, width: number) => taken.free({ x: at.x, y: at.y, w: width, h: HEIGHT });

  const runs = new Taken<Run>();
  for (const line of d.lines) for (const piece of piecesOf(line)) {
    const [a, b] = piece;
    runs.add({ x: Math.min(a.x, b.x) - 1, y: Math.min(a.y, b.y) - 1, w: Math.abs(a.x - b.x) + 2, h: Math.abs(a.y - b.y) + 2, line: line.id, from: line.from, level: level(piece) });
  }
  /** Where no other line comes near, and through a name not its own either, or else where one only crosses. A level line beside words, which lie level too, could be taken for theirs. */
  const best = (at: Point[], width: number, other: (run: Run) => boolean, name = false): Point | undefined => {
    const open = at.filter((x) => free(x, width));
    const clear = (x: Point, counts: (run: Run) => boolean) => runs.free({ x: x.x, y: x.y - NEAR, w: width, h: HEIGHT + 2 * NEAR }, counts);
    const bare = (x: Point) => runs.free({ x: x.x, y: x.y, w: width, h: HEIGHT });
    return (name ? open.find((x) => clear(x, other) && bare(x)) : undefined) ?? open.find((x) => clear(x, other)) ?? open.find((x) => clear(x, (run) => run.level && other(run)));
  };

  // The boxes first: they are shown also where there is no room.
  for (const line of d.lines) {
    const { marks, wrong } = line.facts;
    // One that says what is marked anyway, as that the types differ, has no word of its own.
    const found = findings.get(line.id)?.find((m) => !repeats(m, wrong?.text));
    if (!marks.length && !wrong && !found) continue;
    const all = [...marks.map((m) => m.word).filter(Boolean), ...(wrong ? [`! ${wrong.word}`] : []), ...(found ? [`! ${found.word ? `${found.level}, ${found.word}` : found.level}`] : [])];
    const pieces = piecesOf(line);
    const sized = (text: string) => ({ text, width: Math.max(14, text.length * LINE_CHAR + 8) });
    // A mark is of this line alone, so it does not stand where the line runs together with others of its port.
    const other = (run: Run) => run.line !== line.id;
    const find = (width: number) => best(boxPlaces(pieces, width), width, other) ?? best(boxPlaces(pieces, width, true), width, other);
    const joined = sized(all.join(', '));
    const parts = find(joined.width) || all.length < 2 ? [joined] : all.map(sized);
    for (const [i, part] of parts.entries()) {
      // With no free place it stands at the port all the same, and the next one above it.
      const end = line.points[line.points.length - 1];
      const first = boxPlaces(pieces, part.width)[0] ?? (end && { x: end.x - part.width / 2, y: end.y - HEIGHT / 2 });
      const at = find(part.width) ?? (first && { x: first.x, y: first.y - i * (HEIGHT + 1) });
      if (!at) continue;
      const box = { ...part, x: at.x, y: at.y, warn: !!found || part.text.includes('!') };
      out.get(line.id)!.boxes.push(box);
      place(box);
    }
  }

  const written = new Set<string>();
  for (const line of d.lines) {
    const { name, type } = line.facts;
    if (name === undefined) continue;
    const text = types ? `${cut(name, LINE_NAME)} : ${type}` : cut(name, LINE_NAME);
    const width = text.length * LINE_CHAR;
    const places = namePlaces(piecesOf(line), width);
    // The lines of one port have one name. It is written once.
    const at = written.has(line.from) ? undefined : best(places, width, (run) => run.from !== line.from, true);
    const where = at ?? places[0];
    if (!where) continue;
    const words = { text, width, x: where.x, y: where.y, shown: !!at };
    out.get(line.id)!.name = words;
    if (at) { written.add(line.from); place(words); }
  }
  return out;
}

const GAP_TO_EDGE = 4;
/** The edges of the drawing, wide enough for the small boxes and names beside the blocks too. */
export function boundsWith(bounds: Drawing['bounds'], placed: ReadonlyMap<string, Placed>): Drawing['bounds'] {
  let [left, top, right, bottom] = [bounds.x, bounds.y, bounds.x + bounds.w, bounds.y + bounds.h];
  for (const { boxes, name } of placed.values()) {
    for (const b of name?.shown ? [...boxes, name] : boxes) {
      [left, top] = [Math.min(left, b.x - GAP_TO_EDGE), Math.min(top, b.y - GAP_TO_EDGE)];
      [right, bottom] = [Math.max(right, b.x + b.width + GAP_TO_EDGE), Math.max(bottom, b.y + HEIGHT + GAP_TO_EDGE)];
    }
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}
