/** What a file from outside holds, whichever kind of file it was: sheets of cells, and nothing that was worked out from them. */

export interface GridCell {
  /** A date is a number that the workbook shows as one. An error is what a formula gave, such as #REF!. */
  kind: 'text' | 'number' | 'yesno' | 'date' | 'error';
  value: string | number | boolean;
  /** The cell holds a formula. Its value is the result that was saved with it. */
  formula?: true;
  /** Shown as a percentage: 0.5 reads 50%. */
  percent?: true;
}
export interface GridRow {
  /** As the spreadsheet numbers it, from 1. */
  n: number;
  /** By column, from 0. */
  cells: (GridCell | undefined)[];
}
export interface Grid {
  name: string;
  /** Rows with something in them. */
  rows: GridRow[];
  hidden?: true;
  /** What of the sheet was not read, or reads differently from how it looks. */
  notes: string[];
}

/** A file that is not read any further. The text is for the person who chose it. */
export class FileRefused extends Error {}

/** Limits for a file from outside. A project of 10,000 signals stays far below them. */
export const LIMITS = {
  /** Bytes of one file as it is. */
  file: 40e6,
  /** Bytes that all parts of a workbook unpack to. */
  unpacked: 400e6,
  parts: 2000,
  sheets: 200,
  rows: 500_000,
  cells: 6_000_000,
  columns: 400,
};

export const isBlank = (c: GridCell | undefined): boolean => !c || (typeof c.value === 'string' && c.value.trim() === '');
export const shown = (c: GridCell | undefined): string => (!c ? '' : typeof c.value === 'boolean' ? (c.value ? 'TRUE' : 'FALSE') : String(c.value));

/** "A", "Z", "AA" for 0, 25, 26. */
export function columnName(at: number): string {
  let out = '';
  for (let n = at + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}
