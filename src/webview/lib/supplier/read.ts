import type { PortType, Signal } from '../../../core/model/types';
import { plainName } from '../../../core/newSignal';
import { isNumeric } from '../../../core/onWire';
import { shown, type Grid } from '../../../core/sheets/grid';
import type { FileRow, ReadRow } from '../../../core/supplier/compare';
import type { Held } from '../../../core/supplier/held';
import { takesWords } from '../descriptions/entry';
import { countsFrom, hasBits, kinds, lineOf, NOTHING, oneUnit, readPaste, type Kind, type Read } from '../descriptions/table/paste';
import type { Cells as TableCells } from '../descriptions/table/rows';
import { cellText } from '../sheets/labelSheet';

/** A sheet of a supplier as rows to compare. It is read as Paste rows reads it, and has two more columns: the ID and the text of the supplier. */

export type SupplierKind = Kind | 'supplierId' | 'doc' | 'page';
/** Columns that the reader of Paste rows does not know. */
const OWN: readonly SupplierKind[] = ['supplierId', 'doc', 'page'];
const isOwn = (k: SupplierKind | undefined): k is 'supplierId' | 'doc' | 'page' => !!k && OWN.includes(k);
/** A new signal has a type and a range too. */
export type ReadCells = TableCells;

export interface SheetRead {
  /** Row of the headings, as the spreadsheet numbers it. */
  headingRow: number;
  heading: string[];
  columns: SupplierKind[];
  rows: FileRow[];
  /** Where the bits of the sheet count from. Undefined where it has none. */
  from?: 0 | 1;
  /** Rows with an ID, a label or a frame ID and no name, as the spreadsheet numbers them. They are not compared. */
  nameless: number[];
  /** Headings of columns that have something in them and are not used. */
  unused: string[];
}

export const supplierKinds = (words: boolean): [SupplierKind, string][] => {
  const [skip, name, ...rest] = kinds(words);
  return [skip, name, ['supplierId', 'ID of the supplier'], ['doc', 'Text about the signal'], ['page', 'Page of the document'], ...rest];
};

const DOC = /description|comment|remark|^notes?$|documentation|^definition$/i;
const OWN_ID = /^(supplier|vendor|parameter|param|signal|item|data|unique|permanent|icd)[\s_-]*(id|identifier|no\.?|number|ref(erence)?|code)$|^(uid|ref(erence)?)$/i;
const ANY_ID = /^(id|identifier)$/i;
const PAGE = /^(page|pg\.?)([\s_-]*(no\.?|number))?$/i;
const LABEL = /label|^lbl\b/i;
const FRAME_ID = /^(can|message|msg|frame)[\s_-]*(id|identifier)/i;
/** As many rows as a title and its legend take. */
const TITLE = 25;

function ownColumns(heading: string[], words: boolean): Record<number, SupplierKind> {
  const texts = heading.map((x) => x.trim());
  const placed = texts.some((x) => (words ? LABEL : FRAME_ID).test(x));
  const id = [texts.findIndex((x) => OWN_ID.test(x)), placed ? texts.findIndex((x) => ANY_ID.test(x)) : -1].find((i) => i >= 0);
  const doc = texts.findIndex((x, i) => i !== id && DOC.test(x) && !/bit/i.test(x));
  const page = texts.findIndex((x) => PAGE.test(x));
  return { ...(page < 0 ? {} : { [page]: 'page' as const }), ...(id === undefined ? {} : { [id]: 'supplierId' as const }), ...(doc < 0 ? {} : { [doc]: 'doc' as const }) };
}

/** Undefined where no row of the sheet can be its headings. `mapped`: what a person chose for a column, by its number. `held`: the signals of the port, which show where the bits count from. */
export function readSheet(grid: Grid, port: PortType, mapped: Record<number, SupplierKind> = {}, counts?: 0 | 1, held: Held[] = []): SheetRead | undefined {
  const words = takesWords(port);
  const wide = Math.max(0, ...grid.rows.map((r) => r.cells.length));
  const own = (heading: string[]): Record<number, SupplierKind> => ({ ...ownColumns(heading, words), ...mapped });
  const lineAt = (cells: Grid['rows'][number]['cells'], out: ReadonlySet<number>) => Array.from({ length: wide }, (_, i) => (out.has(i) ? '' : cellText(cells[i]))).join('\t');
  const read = (at: number, rows: Grid['rows'], kindsOf: Record<number, SupplierKind>): Read => {
    // The columns of the supplier are not for that reader, which would take them for something else.
    const aside = new Set(Object.entries(kindsOf).filter(([, k]) => isOwn(k)).map(([i]) => Number(i)));
    const chosen = Object.fromEntries(Object.entries(kindsOf).map(([i, k]) => [i, isOwn(k) ? 'skip' : k])) as Record<number, Kind>;
    return readPaste([grid.rows[at], ...rows].map((r) => lineAt(r.cells, aside)).join('\n'), words, chosen);
  };
  const usable = (x: Read) => !!x.heading && x.columns.includes('name') && x.columns.some((k) => ['label', 'address', 'hexId', 'decId'].includes(k));
  let at = -1;
  for (let i = 0; i < Math.min(TITLE, grid.rows.length) && at < 0; i++) {
    const heading = grid.rows[i].cells.map((c) => shown(c));
    if (heading.filter((x) => x.trim()).length >= 3 && usable(read(i, grid.rows.slice(i + 1, i + 60), own(heading)))) at = i;
  }
  if (at < 0) return undefined;

  const top = grid.rows[at];
  const heading = Array.from({ length: wide }, (_, i) => shown(top.cells[i]).trim());
  const kindsOf = own(heading);
  const again = heading.join('\n');
  // The headings stand again where the table goes on over a page.
  const body = grid.rows.slice(at + 1).filter((r) => Array.from({ length: wide }, (_, i) => shown(r.cells[i]).trim()).join('\n') !== again);
  // A row of which only a column that stands aside says something is a remark or a heading, and no signal. The other reader would leave it out, and all rows below would get the cells of the next one.
  const aside = (i: number) => isOwn(kindsOf[i]);
  const mine = body.filter((r) => r.cells.some((c, i) => !aside(i) && shown(c).trim()));
  const got = read(at, mine, kindsOf);
  const columns: SupplierKind[] = Array.from({ length: wide }, (_, i) => (isOwn(kindsOf[i]) ? kindsOf[i] : got.columns[i] ?? 'skip'));
  const [name, id, doc, order, page] = (['name', 'supplierId', 'doc', 'order', 'page'] as const).map((k) => columns.indexOf(k));
  const from = counts ?? countedAs(mine.map((r, i) => ({ name: shown(r.cells[name]), line: got.rows[i] })), got, held) ?? countsFrom(got);
  const rows = mine.flatMap((r, i): FileRow[] => {
    const line = [...got.rows[i]];
    const said = (n: number) => { const x = n < 0 ? '' : shown(r.cells[n]).trim(); return NOTHING.test(x) ? '' : x; };
    const byteOrder = said(order);
    // The order is held against the frame that is there, which this reader does not know.
    if (order >= 0) line[order] = '';
    // A line across the table, such as "Air data", heads what is below it.
    if (!said(name) || r.cells.filter((c) => shown(c).trim()).length === 1) return [];
    const seen = new Map<string, ReadRow>();
    const readAs = (s?: Signal): ReadRow => {
      const key = s?.id ?? '';
      const had = seen.get(key);
      if (had) return had;
      const { cells, doubts, notes } = lineOf(line, got, s, from);
      if (s && !isNumeric(s.type)) {
        // Tables write 1 and 0 at a flag, which say nothing.
        if (cells.scale && Number(cells.scale) !== 1) doubts.row ??= `The table has the scale ${cells.scale}, and ${s.name} is not a number. Leave the row out, or define another signal for it.`;
        delete cells.scale;
        delete cells.offset;
      }
      if (s && isNumeric(s.type) && !s.unit && cells.unit) notes.push(`The sheet has the unit ${cells.unit}. The signal has none.`);
      const unit = cells.unit && s && isNumeric(s.type) && s.unit && !oneUnit(cells.unit, s.unit) ? cells.unit : undefined;
      const inOther = unit ? (['scale', 'offset'] as const).filter((k) => cells[k]).map((k) => `${k} ${cells[k]}`) : [];
      if (inOther.length) notes.push(`Not compared, as it is in ${unit}: ${inOther.join(', ')}.`);
      const next: ReadRow = { cells, doubts: doubts as Record<string, string>, notes: unit ? notes.filter((x) => !x.startsWith('The table has')) : notes, ...(unit ? { unit } : {}) };
      seen.set(key, next);
      return next;
    };
    return [{ key: String(r.n), n: r.n, ...(said(page) ? { page: said(page) } : {}), id: said(id), name: said(name), doc: said(doc), ...(/motorola|big|msb/i.test(byteOrder) ? { order: 'big' as const } : /intel|little|lsb/i.test(byteOrder) ? { order: 'little' as const } : {}), read: readAs }];
  });
  const placed = columns.flatMap((k, i) => (['supplierId', 'label', 'address', 'hexId', 'decId'].includes(k) ? [i] : []));
  const nameless = body.filter((r) => !shown(r.cells[name]).trim() && r.cells.filter((c) => shown(c).trim()).length > 1 && placed.some((i) => shown(r.cells[i]).trim())).map((r) => r.n);
  const unused = heading.filter((x, i) => x && columns[i] === 'skip' && body.some((r) => shown(r.cells[i]).trim()));
  return { headingRow: top.n, heading, columns, rows, nameless, unused, ...(hasBits(got) ? { from } : {}) };
}

/** Where the bits count from, told by the rows that name a signal of the port: most of them have not moved. Undefined where that does not tell. */
function countedAs(rows: { name: string; line: string[] }[], got: Read, held: Held[]): 0 | 1 | undefined {
  if (!hasBits(got) || !held.length) return undefined;
  const by = new Map<string, Held | undefined>();
  for (const h of held) for (const n of new Set([plainName(h.called), plainName(h.signal.name)])) by.set(n, by.has(n) ? undefined : h);
  const agree = ([0, 1] as const).map((from) => rows.reduce((n, r) => {
    const h = by.get(plainName(r.name));
    if (!h) return n;
    const { cells } = lineOf(r.line, got, h.signal, from);
    const first = cells.first ?? cells.start;
    return n + (first !== undefined && first === (h.cells.first ?? h.cells.start) ? 1 : 0);
  }, 0));
  return agree[0] === agree[1] ? undefined : agree[0] > agree[1] ? 0 : 1;
}

/** The sheet that is most likely meant: the one with most rows that name a signal of the port. */
export function likelySheet(grids: Grid[], port: PortType, names: string[]): number {
  const known = new Set(names.map(plainName));
  const score = grids.map((g) => readSheet(g, port)?.rows.reduce((n, r) => n + (known.has(plainName(r.name)) ? 2 : 1), 1) ?? 0);
  // A hidden sheet is often an older one, so it is only taken where nothing else can be meant.
  const open = score.map((n, i) => (grids[i].hidden ? 0 : n));
  const from = open.some((n) => n > 0) ? open : score;
  const best = Math.max(0, ...from);
  return best ? from.indexOf(best) : -1;
}
