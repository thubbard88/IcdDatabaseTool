import { PORT_HEIGHT, PORT_WIDTH } from '../../../core/blocks/arrange/sizes';
import type { Point } from '../../../core/blocks/arrange';
import { cut, LINE_CHAR, LINE_NAME, type Drawing, type DrawnLine } from './drawing';

/**
 * Where the words of each line stand: its name near the producer, and its small boxes in front of the port that it feeds.
 * No name lies on a block or on other words. Where there is no such place, the name is not written until the line is
 * selected. A small box is always shown.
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

/** What is taken, in squares of the plane, so that a large diagram is not looked through for each word. */
class Taken {
  private cells = new Map<string, Rect[]>();
  private *keys(r: Rect) {
    for (let i = Math.floor(r.x / CELL); i <= Math.floor((r.x + r.w) / CELL); i++)
      for (let j = Math.floor(r.y / CELL); j <= Math.floor((r.y + r.h) / CELL); j++) yield `${i} ${j}`;
  }
  add(r: Rect) { for (const k of this.keys(r)) { const at = this.cells.get(k); if (at) at.push(r); else this.cells.set(k, [r]); } }
  free(r: Rect): boolean {
    for (const k of this.keys(r)) if (this.cells.get(k)?.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h)) return false;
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

/** The places for a small box, on the line: first just before the port. */
function boxPlaces(pieces: Piece[], width: number): Point[] {
  return [...pieces].reverse().flatMap((piece) => {
    const [a, b] = piece;
    if (!level(piece)) return [0.5, 0.75, 0.25].map((part) => ({ x: a.x - width / 2, y: a.y + (b.y - a.y) * part - HEIGHT / 2 }));
    const way = b.x >= a.x ? 1 : -1;
    // On the line, and then just above or below it.
    return [0, -HEIGHT - 1, HEIGHT + 1].flatMap((off) => [10, 10 + width, 10 + 2 * width].map((back) => ({ x: way > 0 ? b.x - back - width : b.x + back, y: b.y - HEIGHT / 2 + off })));
  });
}

export function placeLabels(d: Drawing, types: boolean, findings: ReadonlyMap<string, { level: string }>): Map<string, Placed> {
  const taken = new Taken();
  for (const b of d.boxes) taken.add({ x: b.x, y: b.y, w: b.width, h: b.height });
  for (const e of d.edges) {
    const w = PORT_WIDTH + e.short.length * 7.5 + 6;
    taken.add({ x: e.out ? e.x : e.x - w, y: e.y - PORT_HEIGHT / 2, w, h: PORT_HEIGHT });
  }
  const out = new Map<string, Placed>(d.lines.map((l) => [l.id, { boxes: [] }]));
  const place = (words: Words) => taken.add({ x: words.x, y: words.y, w: words.width, h: HEIGHT });
  const free = (at: Point, width: number) => taken.free({ x: at.x, y: at.y, w: width, h: HEIGHT });

  // The boxes first: they are shown also where there is no room.
  for (const line of d.lines) {
    const { marks, wrong } = line.facts;
    const found = findings.get(line.id);
    if (!marks.length && !wrong && !found) continue;
    const all = [...marks.map((m) => m.word).filter(Boolean), ...(wrong ? [`! ${wrong.word}`] : []), ...(found ? [`! ${found.level}`] : [])];
    const pieces = piecesOf(line);
    const sized = (text: string) => ({ text, width: Math.max(14, text.length * LINE_CHAR + 8) });
    const find = (width: number) => boxPlaces(pieces, width).find((x) => free(x, width));
    const joined = sized(all.join(', '));
    const parts = find(joined.width) || all.length < 2 ? [joined] : all.map(sized);
    for (const [i, part] of parts.entries()) {
      // With no free place it stands at the port all the same, and the next one above it.
      const first = boxPlaces(pieces, part.width)[0];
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
    const at = written.has(line.from) ? undefined : places.find((x) => free(x, width));
    const where = at ?? places[0];
    if (!where) continue;
    const words = { text, width, x: where.x, y: where.y, shown: !!at };
    out.get(line.id)!.name = words;
    if (at) { written.add(line.from); place(words); }
  }
  return out;
}
