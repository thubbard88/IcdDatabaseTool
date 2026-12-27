/** Selecting several rows of a list, as a spreadsheet does (issue 411). A record in two groups has two rows and is one. */

export type Places = readonly (readonly [place: string, record: string])[];

/** The records from one row to another, both included. */
export function between(places: Places, from: string | undefined, to: string): string[] {
  const at = (place: string | undefined) => places.findIndex(([x]) => x === place);
  const b = at(to);
  const a = at(from) < 0 ? b : at(from);
  return [...new Set(places.slice(Math.min(a, b), Math.max(a, b) + 1).map(([, record]) => record))];
}

export const toggled = (picks: ReadonlySet<string>, record: string): Set<string> => {
  const next = new Set(picks);
  if (!next.delete(record)) next.add(record);
  return next;
};
