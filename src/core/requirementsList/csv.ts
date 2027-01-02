/**
 * Reads the requirements of one CSV file. The first row names the columns: ID,
 * title, level, parent, and status if wanted. A cell may name several parents,
 * or both levels, with ; or , between them. It never throws: what it does not understand is in
 * `problems`.
 */
import { csvRows } from '../csv';
import { LISTED, onOneLine, Problems, type Found, type Item, type Level } from './types';

const LEVELS = new Map<string, Level>([['high', 'high'], ['hlr', 'high'], ['low', 'low'], ['llr', 'low']]);
type Column = 'id' | 'title' | 'level' | 'parent' | 'status';
const COLUMNS = new Map<string, Column>([
  ['id', 'id'], ['uid', 'id'], ['title', 'title'], ['level', 'level'], ['parent', 'parent'], ['parents', 'parent'], ['status', 'status'],
]);

/**
 * Rows with a quotation mark that does not stand at an end of its cell. The CSV
 * reader takes it as the start or end of quoted text, which can join two rows.
 */
function strayQuotes(text: string, separator: string): number[] {
  const rows: number[] = [];
  let row = 1;
  let quoted = false;
  let start = true;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const stray = () => { if (rows[rows.length - 1] !== row) rows.push(row); };
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') i++;
      else if (c === '"') { quoted = false; closed = true; }
    } else if (c === separator || c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (c !== separator) row++;
      start = true;
      closed = false;
    } else if (c === '"') {
      if (!start || closed) stray();
      quoted = true;
      start = false;
    } else if (c !== ' ' && c !== '\t') {
      if (closed) stray();
      start = false;
    }
  }
  return rows;
}

/**
 * A word without spaces that starts as `own` does before its last -, or that holds a
 * digit. One that starts with a digit, such as 28V, only when `own` does too.
 */
const likeId = (word: string, own: string) => {
  const start = own.slice(0, own.lastIndexOf('-') + 1);
  return !/[\s"]/.test(word) && ((/\d/.test(word) && (/^\d/.test(own) || !/^\d/.test(word))) || (start !== '' && word.startsWith(start)));
};

/**
 * The lines inside one cell that look like rows of their own: an ID where the ID
 * column is, and a separator. A quotation mark that is missing or in the wrong
 * place makes correct CSV with whole rows inside a cell.
 */
function swallowed(cell: string, separator: string, at: number, own: string, parents: boolean): string[] {
  return cell.split(/\r\n|\r|\n/).slice(1).filter((line) => {
    const words = line.split(separator).map((w) => w.trim());
    if (words.length < 2 || !likeId(words[at] ?? '', own)) return false;
    // A list of parents over several lines is no row: it holds IDs only.
    return !parents || words.some((w) => w !== '' && !likeId(w, own));
  });
}

export function readCsv(text: string, file: string): Found {
  const body = text.replace(/^\uFEFF+/, '');
  const items: Item[] = [];
  const problems = new Problems(LISTED.file, file);
  const say = (line: number, message: string) => { problems.add({ file, line, text: message }); };
  if (body.trim() === '') return { items, problems: [] };

  // The separator is the one with which the first row names an ID column.
  const named = (row: string[] | undefined) => row?.some((c) => COLUMNS.get(c.trim().toLowerCase()) === 'id') ?? false;
  const filled = (row: string[]) => row.some((c) => c.trim() !== '');
  const separator = [',', ';', '\t'].find((s) => named(csvRows(body, s).rows.find(filled)));
  if (!separator) {
    say(1, 'The first row names no column ID. Nothing of this file is read.');
    return { items, problems: problems.all() };
  }

  const { rows, open } = csvRows(body, separator);
  const at = rows.findIndex(filled);
  const names = rows[at].map((c) => c.trim());
  const columns = names.map((n) => COLUMNS.get(n.toLowerCase()));
  names.forEach((n, i) => {
    if (!columns[i] && n) say(at + 1, `The column "${n}" is not read.`);
    else if (columns[i] && columns[i] !== 'parent' && columns.indexOf(columns[i]) !== i) say(at + 1, `A second column "${n}" is not read.`);
  });
  for (const row of strayQuotes(body, separator)) {
    say(row, 'A quotation mark is inside a cell. Rows can be joined or text lost here: put quotation marks round the whole cell and write each mark in it twice.');
  }
  if (open) say(open, 'A quotation mark is opened and never closed. This row and all rows after it are in one cell.');

  const width = names.reduce((most, n, c) => (n ? c + 1 : most), 0);
  rows.forEach((row, i) => {
    if (i <= at || !filled(row)) return;
    const cell = (name: Column) => (row[columns.indexOf(name)] ?? '').trim();
    if (row.some((v, c) => c >= names.length && v.trim() !== '')) say(i + 1, 'This row has more cells than the first row. The extra cells are not read.');
    if (row.some((v, c) => c < names.length && !names[c] && v.trim() !== '')) say(i + 1, 'This row has text in a column without a name. It is not read.');
    const id = cell('id');
    if (!id) { say(i + 1, 'This row has no ID. It is not read.'); return; }
    if (/[\r\n]/.test(id)) { say(i + 1, 'The ID of this row has a line break in it. The row is not read.'); return; }
    if (row.length < width && i + 1 !== open) say(i + 1, 'This row has fewer cells than the first row. The missing cells are taken as empty. Is a line broken in two here?');
    // A quotation mark that is never closed is reported above, with all that it holds.
    if (i + 1 !== open) {
      const more = row.flatMap((v, c) => swallowed(v, separator, columns.indexOf('id'), id, columns[c] === 'parent'));
      if (more.length) say(i + 1, `A cell in quotation marks in this row holds lines that look like rows, the first is "${more[0]}". They are not read as requirements. Is a quotation mark missing or in the wrong place?`);
    }
    const words = cell('level').split(/[;,\r\n]/).map((w) => w.trim()).filter(Boolean);
    for (const word of words) if (!LEVELS.has(word.toLowerCase())) say(i + 1, `The level "${word}" is not known. Write high or low.`);
    const said = new Set(words.map((w) => LEVELS.get(w.toLowerCase())));
    const levels = (['high', 'low'] as const).filter((level) => said.has(level));
    const parents = row.filter((_, c) => columns[c] === 'parent').flatMap((v) => v.split(/[;,\r\n]/)).map((v) => v.trim()).filter(Boolean);
    items.push({
      id, title: onOneLine(cell('title')), status: cell('status'),
      parents, children: [], levels, line: i + 1,
    });
  });
  return { items, problems: problems.all() };
}
