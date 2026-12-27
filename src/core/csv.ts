/**
 * The one place that writes CSV, so that every export is safe to open in a
 * spreadsheet. A text that a spreadsheet would run as a formula gets an
 * apostrophe in front. Give figures as numbers: they are written as they are.
 */

export type Cell = string | number;

/**
 * Starts like a formula, with or without apostrophes in front. Those count, so
 * that a name that really is "'=x" gets one more, and reading takes off
 * exactly the one that was added. The wide signs are read as the plain ones
 * in some languages.
 */
const FORMULA = /^'*(?:\s*[=+\-@＝＋－＠]|[\t\r\n])/;

const guard = (s: string) => (FORMULA.test(s) ? `'${s}` : s);
/** Undoes what the writer did. Leaves a name that merely starts with an apostrophe alone. */
export const unguard = (s: string) => (s.startsWith("'") && FORMULA.test(s) ? s.slice(1) : s);

const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`;

export interface CsvStyle {
  /** Line ending; a spreadsheet takes either. */
  end?: '\r\n' | '\n';
  /** Put quotes round every cell, not only those that need them. */
  quoteAll?: boolean;
}

export function toCsv(rows: Cell[][], { end = '\r\n', quoteAll = false }: CsvStyle = {}): string {
  const cell = (c: Cell) => {
    const s = typeof c === 'number' ? String(c) : guard(c);
    // Quotes also keep blanks at either end, which the reader drops otherwise.
    return quoteAll || /[",\r\n]/.test(s) || s !== s.trim() ? quoted(s) : s;
  };
  return rows.map((r) => r.map(cell).join(',') + end).join('');
}

/**
 * Rows as a spreadsheet copies them, with a tab between two cells. It puts quotation marks around a cell only for a tab, a
 * new line or a mark in it. Any other mark is a part of the text, as in 5" pipe, and joins no lines.
 */
export function tabRows(text: string): string[][] {
  const rows: string[][] = [[]];
  const cell = /(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))([\t\n]|$)/y;
  for (let more = true; more;) {
    const [, whole, plain, end] = cell.exec(text)!;
    rows[rows.length - 1].push(unguard(whole === undefined ? plain.trim() : whole.replace(/""/g, '"')));
    if (end === '\n') rows.push([]);
    more = end !== '';
  }
  return rows;
}

/** Reads CSV into names as they were typed. Blanks round a cell are dropped unless they are inside its quotes. */
export const parseCsv = (text: string): string[][] => csvRows(text).rows.filter((r) => r.some((v) => v.trim() !== ''));

/** Every row, blank ones too, so that a place in it is the row a spreadsheet shows. `open` is the row in which a quotation mark is never closed. */
export function csvRows(text: string, separator = ','): { rows: string[][]; open?: number } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQ = false;
  let whole = false;
  const cell = () => { row.push(unguard(whole ? cur : cur.trim())); cur = ''; whole = false; };
  const line = () => { cell(); rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = false;
      else cur += c;
    } else if (c === '"') {
      if (!whole && cur.trim() === '') { cur = ''; whole = true; }
      inQ = true;
    } else if (c === separator) cell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      line();
    } else if (!whole || c.trim() !== '') cur += c;
  }
  const open = inQ ? rows.length + 1 : undefined;
  if (cur !== '' || whole || row.length) line();
  return { rows, ...(open ? { open } : {}) };
}
