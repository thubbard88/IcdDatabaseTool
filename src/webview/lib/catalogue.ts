/** Searching, sorting and grouping shared by the signal and the device catalogue. */

/** Names compare without their brackets, and "Label 2" sorts before "Label 10". */
const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const text = (a: string, b: string) => order.compare(a.replace(/^\[/, ''), b.replace(/^\[/, ''));

/** Missing numbers sort last whichever way the column is sorted. */
export const number = (a: number | undefined, b: number | undefined, descending: boolean) =>
  a === undefined ? (b === undefined ? 0 : 1) : b === undefined ? -1 : descending ? b - a : a - b;

/** The words of a search. Every one of them must appear somewhere in the text of a row. */
export const wordsOf = (search: string) => search.toLowerCase().split(/\s+/).filter(Boolean);
export const hasWords = (hay: string, words: string[]) => words.every((word) => hay.includes(word));

export interface Group<R> {
  /** Empty when the view is not grouped. */
  title: string;
  rows: R[];
}

/**
 * Sorted rows under sorted headings. A row with several titles is listed under
 * each. Titles follow `titles`, then the alphabet, and the one that stands for
 * "nothing" (not on a bus, no type) comes last.
 */
export function grouped<R>(rows: R[], titlesOf: (row: R) => string[], compare: (a: R, b: R) => number, titles: string[] = [], nothing?: string): Group<R>[] {
  const groups = new Map<string, R[]>();
  for (const row of [...rows].sort(compare)) {
    for (const title of titlesOf(row)) {
      const here = groups.get(title);
      if (here) here.push(row);
      else groups.set(title, [row]);
    }
  }
  const place = new Map(titles.map((title, i) => [title, i]));
  const rank = (title: string) => (title === nothing ? Infinity : place.get(title) ?? titles.length);
  return [...groups.entries()]
    .sort(([a], [b]) => (rank(a) === rank(b) ? text(a, b) : rank(a) - rank(b)))
    .map(([title, list]) => ({ title, rows: list }));
}
