import type { Point } from './types';

/** What the lines of one out port share, and where they branch. */

/** The part from the start that all routes share. */
export function sharedStart(routes: Point[][]): Point[] {
  const shared = [routes[0][0]];
  for (let i = 1; routes.every((r) => i < r.length); i++) {
    const from = shared[i - 1];
    const ends = routes.map((r) => r[i]);
    const way = (p: Point) => [Math.sign(p.x - from.x), Math.sign(p.y - from.y)].join();
    if (ends.some((p) => way(p) !== way(ends[0]))) break;
    const long = (p: Point) => Math.abs(p.x - from.x) + Math.abs(p.y - from.y);
    const end = ends.reduce((a, b) => (long(b) < long(a) ? b : a));
    shared.push(end);
    if (ends.some((p) => long(p) !== long(end))) break;
  }
  return shared;
}

/** The points from which the lines go in three or four directions. */
export function dotsOf(routes: Point[][]): Point[] {
  const parts = routes.flatMap((r) => r.slice(1).map((b, i) => [r[i], b] as const));
  const seen = new Set<string>();
  return routes.flat().filter((p) => {
    const key = `${p.x} ${p.y}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const ways = new Set<string>();
    for (const [a, b] of parts) {
      if (p.x < Math.min(a.x, b.x) || p.x > Math.max(a.x, b.x) || p.y < Math.min(a.y, b.y) || p.y > Math.max(a.y, b.y)) continue;
      for (const end of [a, b]) if (end.x !== p.x || end.y !== p.y) ways.add([Math.sign(end.x - p.x), Math.sign(end.y - p.y)].join());
    }
    return ways.size > 2;
  });
}
