/** Which file a draft was made from, as a line in the description of the interface revision, for people to read. The rows are in `supplierSheets`: kept.ts. */

export interface Source {
  /** Number of the supplier's document, and its revision. */
  document: string; revision: string;
  file: string; sheet: string;
  /** SHA-256 of the file. */
  sum: string;
  /** "2026-12-27" */
  date: string;
}

const clean = (x: string) => x.replace(/\s+/g, ' ').trim();
const LINE = /^Supplier document (.*?)(?:, revision (.*?))?, for (\S+): (.*), sheet (.*), SHA-256 ([0-9a-f]{64}), read on (\S+)\.$/;
const NONE = 'without a number';

export const sourceLine = (port: string, x: Source): string =>
  `Supplier document ${clean(x.document) || NONE}${clean(x.revision) ? `, revision ${clean(x.revision)}` : ''}, for ${port}: ${clean(x.file)}, sheet ${clean(x.sheet)}, SHA-256 ${x.sum}, read on ${x.date}.`;

const lines = (text: string | undefined) => (text ? text.split('\n') : []);
/** The file that a revision last took for this port. */
export function sourceOf(description: string | undefined, port: string): Source | undefined {
  for (const line of lines(description)) {
    const m = LINE.exec(line.trim());
    if (m?.[3] === port) return { document: m[1] === NONE ? '' : m[1], revision: m[2] ?? '', file: m[4], sheet: m[5], sum: m[6], date: m[7] };
  }
  return undefined;
}
/** The same document, whatever the day it was read and whatever the file is called. */
export const sameSource = (a: Source | undefined, b: Source): boolean => !!a && a.sum === b.sum && clean(a.sheet) === clean(b.sheet) && clean(a.document) === clean(b.document) && clean(a.revision) === clean(b.revision);
/** The description with this file for the port, in the place of the one before. What a person wrote stays. */
export const withSource = (description: string | undefined, port: string, x: Source): string =>
  [...lines(description).filter((l) => LINE.exec(l.trim())?.[3] !== port), sourceLine(port, x)].join('\n');
