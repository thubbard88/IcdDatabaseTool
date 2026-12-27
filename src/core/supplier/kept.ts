import { keyOf } from '../diff';
import { plainName } from '../newSignal';
import type { InterfaceDefinition, InterfaceRevision, LeftRow, SupplierSheet } from '../instances/types';

/**
 * Where the values of a description are from: which row of which sheet, and what the supplier calls the parameter. It is
 * kept with the revision that the import made, and found from there on. See docs/design/supplier-revision.md, section 4.
 */

/** A row of a sheet that a revision took in. */
export interface TakenRow { /** Held.key: frame and signal. */ key: string; row: number; /** ID of the supplier. Empty where it has none. */ id: string; page?: string }

const flat = (x: string) => x.replace(/\s+/g, ' ').trim();
const written = (x: TakenRow): string => [x.key, x.row, flat(x.id), flat(x.page ?? '')].join('\t').trimEnd();
function read(text: string): TakenRow {
  const [key, row, id = '', page = ''] = text.split('\t');
  return { key, row: Number(row), id, ...(page ? { page } : {}) };
}
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const rowsText = (rows: TakenRow[]): string[] => rows.map(written).sort(byText);

const sheetKey = (x: SupplierSheet) => keyOf('supplierSheets', x);
const keyIn = (text: string) => text.slice(0, text.indexOf('\t'));
/** Whether two rows are about one parameter: by the ID of the supplier, and by the name where one of them has none. */
const oneRow = (a: LeftRow, b: LeftRow) => (a.id && b.id ? a.id === b.id : plainName(a.name) === plainName(b.name));

/**
 * The sheets of a draft with one more. The new one takes over what it names from those before for the same port, and one
 * of which nothing is left goes.
 */
export function withSheet(had: SupplierSheet[] | undefined, now: SupplierSheet): SupplierSheet[] {
  const named = new Set(now.rows.map(keyIn));
  const before = (had ?? []).flatMap((x): SupplierSheet[] => {
    if (sheetKey(x) === sheetKey(now)) return [];
    if (x.port !== now.port) return [x];
    const rows = x.rows.filter((r) => !named.has(keyIn(r)));
    const left = x.left?.filter((r) => !now.left?.some((y) => oneRow(r, y)));
    const { left: _was, ...rest } = x;
    return rows.length || left?.length ? [{ ...rest, rows, ...(left?.length ? { left } : {}) }] : [];
  });
  return [...before, now];
}

/** Where the value of a field is from. */
export interface From extends Omit<TakenRow, 'key'> { sheet: SupplierSheet; /** Label of the revision that the import made. */ label: string }
/** What earlier imports for one port said, seen from one revision. */
export interface Earlier {
  /** By Held.key. */
  from: ReadonlyMap<string, From>;
  left: (LeftRow & { label: string })[];
}
export const NOTHING_EARLIER: Earlier = { from: new Map(), left: [] };

/** The rows of an entry, taken apart once. */
const apart = new WeakMap<SupplierSheet, TakenRow[]>();
const rowsOf = (x: SupplierSheet): TakenRow[] => { let had = apart.get(x); if (!had) { had = x.rows.map(read); apart.set(x, had); } return had; };

/** A revision and those it was made from, the nearest one first. */
function back(owner: InterfaceDefinition, revisionId: string): InterfaceRevision[] {
  const by = new Map(owner.revisions.map((r) => [r.id, r]));
  const out: InterfaceRevision[] = [];
  for (let r = by.get(revisionId); r && !out.includes(r); r = by.get(r.basedOn ?? '')) out.push(r);
  return out;
}

const found = new WeakMap<InterfaceDefinition, Map<string, Earlier>>();
/** What the imports up to a revision said for a port. The nearest one counts. Worked out once for each version of the description. */
export function earlierOf(owner: InterfaceDefinition, revisionId: string, port: string): Earlier {
  const known = found.get(owner) ?? new Map<string, Earlier>();
  found.set(owner, known);
  const at = JSON.stringify([revisionId, port]);
  const had = known.get(at);
  if (had) return had;
  const from = new Map<string, From>();
  const left: Earlier['left'] = [];
  // Names and IDs that a nearer import has taken in or left out.
  const told = new Set<string>();
  for (const r of back(owner, revisionId)) {
    const sheets = (r.supplierSheets ?? []).filter((x) => x.port === port).reverse();
    for (const x of sheets) for (const row of x.left ?? []) if (!(row.id && told.has(row.id)) && !left.some((y) => oneRow(y, row))) left.push({ ...row, label: r.label });
    for (const sheet of sheets) for (const { key, ...row } of rowsOf(sheet)) {
      if (row.id) told.add(row.id);
      if (!from.has(key)) from.set(key, { ...row, sheet, label: r.label });
    }
  }
  const out = from.size || left.length ? { from, left } : NOTHING_EARLIER;
  known.set(at, out);
  return out;
}

/** "row 12, page 4" */
export const rowWords = (x: { row: number; page?: string }): string => `row ${x.row}${x.page ? `, page ${x.page}` : ''}`;
/** "Row 12 of sheet CAN1, ICD-FQ7 revision D, ID FQ-10001. Taken in with revision 1.1." */
export function fromWords(x: From): string {
  const { document, revision, file, sheet } = x.sheet;
  const words = rowWords(x);
  return `${words[0].toUpperCase()}${words.slice(1)} of sheet ${sheet}, ${document || file}${revision ? ` revision ${revision}` : ''}${x.id ? `, ID ${x.id}` : ''}. Taken in with revision ${x.label}.`;
}
