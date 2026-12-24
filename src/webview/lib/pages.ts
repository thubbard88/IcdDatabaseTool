/**
 * A long list, one page at a time. A project can have a hundred thousand
 * requirements, and a page that held them all would take the editor half a
 * minute. The rows are running text of any height, so they are cut into pages
 * and not drawn as they scroll into view, as the cells of the routing matrix
 * are: what is on a page can be searched, copied, printed and read out whole.
 */

/** Rows of a group, from the first up to but not including the last. */
export interface Slice {
  group: number;
  from: number;
  to: number;
}

export const PAGE_ROWS = 200;

/** Cuts groups of so many rows into pages. A small group stays whole; a large one goes on, on the next page. There is always one page. */
export function pagesOf(groups: readonly number[], most = PAGE_ROWS): Slice[][] {
  const pages: Slice[][] = [[]];
  let left = most;
  const turn = () => { if (pages[pages.length - 1].length) pages.push([]); left = most; };
  groups.forEach((rows, group) => {
    if (left <= 0 || (rows > left && rows <= most / 4)) turn();
    let from = 0;
    do {
      if (left <= 0) turn();
      const to = Math.min(rows, from + left);
      pages[pages.length - 1].push({ group, from, to });
      // A folded group takes the room of its heading.
      left -= Math.max(1, to - from);
      from = to;
    } while (from < rows);
  });
  return pages;
}

/** The page that has a row, or the first. */
export const pageWith = (pages: Slice[][], group: number, row = 0): number =>
  Math.max(0, pages.findIndex((page) => page.some((s) => s.group === group && row >= s.from && (row < s.to || s.to === s.from))));

/** What is on a page in numbers people count with: rows 201 to 400. */
export function rangeOf(pages: Slice[][], page: number): { first: number; last: number } {
  const rows = (xs: Slice[]) => xs.reduce((n, s) => n + s.to - s.from, 0);
  const before = pages.slice(0, page).reduce((n, x) => n + rows(x), 0);
  return { first: before + 1, last: before + rows(pages[page]) };
}
