import { csvRows } from '../csv';
import { plural } from '../routing';
import { FileRefused, LIMITS, type Grid, type GridRow } from './grid';
import { readXlsx } from './xlsx';

/** From the bytes of a file that somebody chose to its cells. */

export interface ReadFile {
  name: string;
  /** Tells whether it is the same file when it is chosen again. */
  sum: string;
  /** How the text of a CSV file was read, to be checked by eye. */
  as?: string;
  grids: Grid[];
}

async function sumOf(bytes: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function textOf(bytes: Uint8Array): { text: string; as: string } {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), as: 'UTF-16' };
  if (a === 0xfe && b === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), as: 'UTF-16' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), as: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), as: 'Windows-1252, as it is not UTF-8. Check characters such as ° and µ' };
  }
}

const SEPARATORS = [[',', 'commas'], [';', 'semicolons'], ['\t', 'tabs']] as const;

/** The one that parts the first lines into most cells, and what it is called. Excel uses the one of the country it runs in. */
export function separatorOf(text: string): (typeof SEPARATORS)[number] {
  const start = text.slice(0, 20_000);
  const cells = (s: string) => csvRows(start, s).rows.slice(0, 20).reduce((n, r) => n + r.length - 1, 0);
  return SEPARATORS.reduce((best, x) => (cells(x[0]) > cells(best[0]) ? x : best));
}

function readCsv(name: string, bytes: Uint8Array): { grid: Grid; as: string } {
  const { text, as } = textOf(bytes);
  if (text.includes('\0')) throw new FileRefused(`${name} is not a text file, so it was not read as CSV.`);
  const [separator, called] = separatorOf(text);
  const { rows, open } = csvRows(text, separator);
  if (open) throw new FileRefused(`${name}: a quotation mark is opened and never closed, so it is not certain where the cells end. The file was not read.`);
  if (rows.length > LIMITS.rows) throw new FileRefused(`${name} has more than ${LIMITS.rows.toLocaleString('en-US')} rows, so it was not read.`);
  let wide = 0;
  const out: GridRow[] = [];
  rows.forEach((r, i) => {
    if (r.length > LIMITS.columns) wide++;
    const cut = r.slice(0, LIMITS.columns);
    if (cut.some((x) => x.trim())) out.push({ n: i + 1, cells: cut.map((value) => (value.trim() ? { kind: 'text' as const, value } : undefined)) });
  });
  return { grid: { name: name.replace(/\.[^.]*$/, ''), rows: out, notes: wide ? [`${plural(wide, 'row')} with more than ${LIMITS.columns} cells. The rest of them is not read.`] : [] }, as: `${as}, with ${called} between the cells` };
}

export async function readFile(name: string, bytes: Uint8Array): Promise<ReadFile> {
  if (!bytes.length) throw new FileRefused(`${name} is empty.`);
  if (bytes.length > LIMITS.file) throw new FileRefused(`${name} is larger than ${LIMITS.file / 1e6} MB, so it was not read.`);
  const sum = await sumOf(bytes);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { name, sum, grids: await readXlsx(bytes) };
  // An old .xls, or an .xlsx with a password, which Excel packs in the old way.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new FileRefused(`${name} is in the old Excel format, or it is protected with a password. Save it as an .xlsx workbook without a password.`);
  if (/\.xls[xmb]?$/i.test(name)) throw new FileRefused(`${name} is not an Excel workbook, or it is damaged.`);
  const { grid, as } = readCsv(name, bytes);
  return { name, sum, as, grids: [grid] };
}
