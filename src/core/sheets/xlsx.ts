import { columnName, FileRefused, LIMITS, type Grid, type GridCell } from './grid';
import { unzip, zip } from './zip';

/**
 * Reading and writing the cells of an Excel workbook (.xlsx). Nothing in it is run: a formula gives the result that was
 * saved with it, and macros, links, drawings and outside parts are not even unpacked.
 */

// ---------------------------------------------------------------------------
// XML, as far as a workbook needs it

interface Tag { name: string; attributes: string; opens: boolean; closes: boolean; /** What stands before it, since the last tag. */ text: string }

const ENTITY: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** Only the five entities that XML itself has, and characters by number. Others need a DTD, and one with a DTD is refused. */
const plain = (s: string) => (s.includes('&') ? s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(\w+));/g, (all, hex, dec, name) => {
  if (name) return Object.hasOwn(ENTITY, name) ? ENTITY[name] : all;
  const code = hex ? parseInt(hex, 16) : Number(dec);
  return code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD';
}) : s);

/** Goes through the tags once, from the first to the last. Prefixes of names are left out. */
function* tags(xml: string): Generator<Tag> {
  let at = 0;
  let text = '';
  for (;;) {
    const from = xml.indexOf('<', at);
    if (from < 0) return;
    text += plain(xml.slice(at, from));
    const skip = (end: string) => { const to = xml.indexOf(end, from); if (to < 0) throw new FileRefused(BROKEN); return to + end.length; };
    if (xml.startsWith('<!--', from)) { at = skip('-->'); continue; }
    if (xml.startsWith('<![CDATA[', from)) { at = skip(']]>'); text += xml.slice(from + 9, at - 3); continue; }
    if (xml.startsWith('<?', from)) { at = skip('?>'); continue; }
    if (xml.startsWith('<!', from)) throw new FileRefused('The workbook holds a document type, which no spreadsheet program writes. It was not read.');
    let to = from + 1;
    for (let quote = ''; ; to++) {
      if (to >= xml.length) throw new FileRefused(BROKEN);
      const c = xml[to];
      if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break;
    }
    const closing = xml[from + 1] === '/';
    const single = xml[to - 1] === '/';
    const inside = xml.slice(from + (closing ? 2 : 1), single ? to - 1 : to);
    let cut = 0;
    while (cut < inside.length && !/\s/.test(inside[cut])) cut++;
    const whole = inside.slice(0, cut);
    yield { name: whole.slice(whole.indexOf(':') + 1), attributes: inside.slice(cut), opens: !closing, closes: closing || single, text };
    text = '';
    at = to + 1;
  }
}
const BROKEN = 'The workbook is damaged or incomplete, so it was not read.';

function attribute({ attributes }: Tag, name: string): string | undefined {
  const m = new RegExp(`(?:^|[\\s:])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return m ? plain(m[1] ?? m[2]) : undefined;
}

/** Excel writes characters that XML does not allow as _x000D_, and such a text itself as _x005F_x000D_. */
const unescaped = (s: string) => (s.includes('_x') ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : s);
const escaped = (s: string) => s.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
  // eslint-disable-next-line no-control-regex
  .replace(/[\x00-\x08\x0b-\x1f\ufffe\uffff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------
// Reading

/** Built-in number formats that show a date or a time. */
const DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
type Look = 'date' | 'percent' | undefined;
function lookOf(id: number, code: string | undefined): Look {
  if (code === undefined) return DATES.has(id) ? 'date' : id === 9 || id === 10 ? 'percent' : undefined;
  const bare = code.replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');
  return /[ymdhs]/i.test(bare.replace(/general/gi, '')) ? 'date' : bare.includes('%') ? 'percent' : undefined;
}

function readStyles(xml: string): Look[] {
  const codes = new Map<number, string>();
  const out: Look[] = [];
  let inCells = false;
  for (const t of tags(xml)) {
    if (t.name === 'numFmt' && t.opens) codes.set(Number(attribute(t, 'numFmtId')), attribute(t, 'formatCode') ?? '');
    else if (t.name === 'cellXfs') inCells = t.opens;
    else if (t.name === 'xf' && t.opens && inCells) { const id = Number(attribute(t, 'numFmtId') ?? 0); out.push(lookOf(id, codes.get(id))); }
  }
  return out;
}

function readStrings(xml: string): string[] {
  const out: string[] = [];
  let now = '';
  let phonetic = false;
  for (const t of tags(xml)) {
    if (t.name === 'si' && t.opens) now = '';
    if (t.name === 'rPh') phonetic = t.opens && !t.closes;
    if (t.name === 't' && t.closes && !t.opens && !phonetic) now += t.text;
    if (t.name === 'si' && t.closes) out.push(unescaped(now));
  }
  return out;
}

/** "BC12" gives column 54. */
function columnOf(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length && ref[i] >= 'A' && ref[i] <= 'Z'; i++) n = n * 26 + ref.charCodeAt(i) - 64;
  return n - 1;
}

interface Budget { rows: number; cells: number }

function readSheet(xml: string, grid: Grid, strings: string[], looks: Look[], budget: Budget): void {
  let row: Grid['rows'][number] | undefined;
  let [last, column] = [0, -1];
  let type = '';
  let look: Look;
  let value: string | undefined;
  let inline = '';
  let formula = false;
  let phonetic = false;
  let [formulas, dropped] = [0, 0];
  const cell = (): GridCell | undefined => {
    const more = formula ? { formula: true as const } : {};
    if (type === 'inlineStr') return { kind: 'text', value: unescaped(inline), ...more };
    if (value === undefined) return formula ? { kind: 'error', value: 'a formula without a saved result', ...more } : undefined;
    if (type === 's') { const s = strings[Number(value)]; if (s === undefined) throw new FileRefused(BROKEN); return { kind: 'text', value: s, ...more }; }
    if (type === 'str') return { kind: 'text', value: unescaped(value), ...more };
    if (type === 'b') return { kind: 'yesno', value: value.trim() === '1', ...more };
    if (type === 'e') return { kind: 'error', value, ...more };
    if (type === 'd') return { kind: 'date', value, ...more };
    const n = Number(value);
    if (value.trim() === '' || !Number.isFinite(n)) return { kind: 'error', value, ...more };
    return { kind: look === 'date' ? 'date' : 'number', value: n, ...(look === 'percent' ? { percent: true as const } : {}), ...more };
  };
  for (const t of tags(xml)) {
    switch (t.name) {
      case 'row':
        if (t.opens) {
          last = Number(attribute(t, 'r') ?? last + 1);
          if (!Number.isInteger(last) || last < 1) throw new FileRefused(BROKEN);
          row = { n: last, cells: [] };
          column = -1;
        }
        if (t.closes && row) {
          if (row.cells.length) {
            if (--budget.rows < 0) throw new FileRefused(`The file has more than ${LIMITS.rows.toLocaleString('en-US')} rows, so it was not read.`);
            grid.rows.push(row);
          }
          row = undefined;
        }
        break;
      case 'c':
        if (t.opens) {
          const ref = attribute(t, 'r');
          column = ref ? columnOf(ref) : column + 1;
          [type, look, value, inline, formula] = [attribute(t, 't') ?? 'n', looks[Number(attribute(t, 's') ?? 0)], undefined, '', false];
        }
        if (t.closes && row) {
          const x = cell();
          if (x) {
            if (--budget.cells < 0) throw new FileRefused(`The file has more than ${LIMITS.cells.toLocaleString('en-US')} cells, so it was not read.`);
            if (x.formula) formulas++;
            if (column < 0 || column >= LIMITS.columns) dropped++;
            else row.cells[column] = x;
          }
        }
        break;
      case 'v': if (t.closes && !t.opens) value = t.text; break;
      case 'f': if (t.opens) formula = true; break;
      case 'rPh': phonetic = t.opens && !t.closes; break;
      case 't': if (t.closes && !t.opens && !phonetic) inline += t.text; break;
      case 'mergeCell': if (t.opens && !grid.notes.includes(MERGED)) grid.notes.push(MERGED); break;
      default:
    }
  }
  if (formulas) grid.notes.push(`${formulas === 1 ? 'One cell holds a formula' : `${formulas} cells hold formulas`}. The result that was saved in the file is read, and nothing is worked out again.`);
  if (dropped) grid.notes.push(`Cells beyond column ${columnName(LIMITS.columns - 1)} are not read.`);
  grid.rows.sort((a, b) => a.n - b.n);
}
const MERGED = 'It has merged cells. Only the first cell of each has the value, and the others are empty.';

function decoded(bytes: Uint8Array): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(wide).decode(bytes);
}

/** The path of a part that another part names. */
function resolved(from: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const out = from.split('/').slice(0, -1);
  for (const x of target.split('/')) { if (x === '..') out.pop(); else if (x !== '.') out.push(x); }
  return out.join('/');
}
const relsOf = (path: string) => path.replace(/([^/]*)$/, '_rels/$1.rels');

export async function readXlsx(bytes: Uint8Array, limits = LIMITS): Promise<Grid[]> {
  const parts = unzip(bytes, limits.unpacked);
  const text = async (name: string) => { const x = await parts.read(name); return x && decoded(x); };
  const links = async (of: string) => {
    const out = new Map<string, { type: string; target: string }>();
    for (const t of tags((await text(relsOf(of))) ?? '')) {
      if (t.name !== 'Relationship' || !t.opens || attribute(t, 'TargetMode') === 'External') continue;
      out.set(attribute(t, 'Id') ?? '', { type: (attribute(t, 'Type') ?? '').replace(/.*\//, ''), target: resolved(of, attribute(t, 'Target') ?? '') });
    }
    return out;
  };
  const main = [...(await links('')).values()].find((x) => x.type === 'officeDocument')?.target ?? 'xl/workbook.xml';
  const book = await text(main);
  if (!book) throw new FileRefused('This is not an Excel workbook. Choose an .xlsx file, or save the workbook as one.');
  const rels = await links(main);
  const part = async (type: string) => { const x = [...rels.values()].find((r) => r.type === type); return x && text(x.target); };
  const strings = readStrings((await part('sharedStrings')) ?? '');
  const looks = readStyles((await part('styles')) ?? '');
  const budget: Budget = { rows: limits.rows, cells: limits.cells };
  const out: Grid[] = [];
  for (const t of tags(book)) {
    if (t.name !== 'sheet' || !t.opens) continue;
    if (out.length >= limits.sheets) throw new FileRefused(`The file has more than ${limits.sheets} sheets, so it was not read.`);
    const link = rels.get(/(?:^|\s)[\w.-]+:id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(t.attributes)?.slice(1).find(Boolean) ?? '');
    const grid: Grid = { name: attribute(t, 'name') ?? '', rows: [], notes: [], ...(/hidden/i.test(attribute(t, 'state') ?? '') ? { hidden: true as const } : {}) };
    // A chart has a sheet of its own, without cells.
    const xml = link?.type === 'worksheet' ? await text(link.target) : undefined;
    if (xml === undefined && link?.type === 'worksheet') throw new FileRefused(BROKEN);
    if (xml === undefined) continue;
    readSheet(xml, grid, strings, looks, budget);
    out.push(grid);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Writing

export interface OutSheet {
  name: string;
  columns: { heading: string; width: number; /** Left as text when somebody types in it, so that 0206 stays 0206. */ text: boolean }[];
  rows: (string | number | undefined)[][];
}

/** The most characters Excel takes in one cell. It calls a file with more damaged. */
export const MAX_TEXT = 32767;
/** With this mark Excel goes on taking the text for a text, also after somebody has edited the cell. */
const FORMULA = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/;
const [GENERAL, TEXT, QUOTED, HEADING] = [0, 1, 2, 3];

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const KIND = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

function sheetXml({ columns, rows }: OutSheet): string {
  const text = (at: string, s: string, style: number) => `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escaped(s)}</t></is></c>`;
  const out = [HEAD, `<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>`];
  columns.forEach((c, i) => out.push(`<col min="${i + 1}" max="${i + 1}" width="${c.width}" style="${c.text ? TEXT : GENERAL}" customWidth="1"/>`));
  out.push('</cols><sheetData><row r="1">', ...columns.map((c, i) => text(`${columnName(i)}1`, c.heading, HEADING)), '</row>');
  rows.forEach((row, r) => {
    out.push(`<row r="${r + 2}">`);
    row.forEach((v, i) => {
      if (v === undefined || v === '') return;
      const at = `${columnName(i)}${r + 2}`;
      out.push(typeof v === 'number' ? `<c r="${at}"><v>${v}</v></c>` : text(at, v, FORMULA.test(v) ? QUOTED : TEXT));
    });
    out.push('</row>');
  });
  out.push('</sheetData></worksheet>');
  return out.join('');
}

export function writeXlsx(sheets: OutSheet[]): Promise<Uint8Array> {
  const part = (name: string, xml: string): [string, Uint8Array] => [name, new TextEncoder().encode(xml)];
  const styles = `<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`
    + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
    + '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    + '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>'
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return zip([
    part('[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${KIND}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${KIND}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${KIND}.worksheet+xml"/>`).join('')}</Types>`),
    part('_rels/.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    part('xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><sheets>${sheets.map((s, i) => `<sheet name="${escaped(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    part('xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`),
    part('xl/styles.xml', HEAD + styles),
    ...sheets.map((s, i) => part(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s))),
  ]);
}
