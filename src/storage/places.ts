/**
 * The order of records that each have a file of their own. A folder has no
 * order, and results name records in the order of the project, so each file
 * says a number, its place. Two people who each add a record at the end give
 * the same number: then the ID decides, and Git has nothing to settle.
 */

export interface Placed { place: number; id: string }

export const byPlace = (a: Placed, b: Placed) => a.place - b.place || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Positions in a row that rises throughout, as many as there can be. */
function longestRise(xs: (Placed | undefined)[]): Set<number> {
  const ends: number[] = [];
  const before: number[] = [];
  xs.forEach((x, i) => {
    if (!x) return;
    let [low, high] = [0, ends.length];
    while (low < high) { const mid = (low + high) >> 1; if (byPlace(xs[ends[mid]]!, x) < 0) low = mid + 1; else high = mid; }
    before[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const out = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = before[i]) out.add(i);
  return out;
}

/** The place of each record, in the order they are to have. One keeps the place it has where that is possible, so that its file stays as it is. */
export function placesFor(ids: string[], stored: ReadonlyMap<string, number>): number[] {
  const had = ids.map((id): Placed | undefined => { const place = stored.get(id); return place === undefined ? undefined : { place, id }; });
  const keep = longestRise(had);
  const out: number[] = [];
  for (let i = 0; i < ids.length;) {
    if (keep.has(i)) { out.push(had[i]!.place); i += 1; continue; }
    // A run without a place goes between its neighbours.
    let end = i;
    while (end < ids.length && !keep.has(end)) end += 1;
    const [last, next] = [out.at(-1), end < ids.length ? had[end]!.place : undefined];
    const step = last === undefined || next === undefined ? 1 : (next - last) / (end - i + 1);
    const from = last ?? (next === undefined ? 0 : next - (end - i) - 1);
    for (let k = 1; i < end; i++, k++) out.push(from + k * step);
  }
  // No room between two neighbours, which takes some fifty records put in the same gap one after the other: number them all afresh.
  return out.every((place, i) => i === 0 || byPlace({ place: out[i - 1], id: ids[i - 1] }, { place, id: ids[i] }) < 0) ? out : ids.map((_, i) => i + 1);
}
