import type { DeviceType, PortType } from '../../../core/model/types';
import { takesWords } from '../descriptions/entry';
import { descriptionsOf, newest, targetOf, titleOf } from '../../../core/descriptions/list';
import { readPaste, type Kind } from '../descriptions/table/paste';
import type { InstanceDesign } from '../../../core/instances/types';
import type { Target } from '../../../core/places';
import type { ReadFile } from '../../../core/sheets/files';
import { isBlank, shown, type Grid, type GridCell } from '../../../core/sheets/grid';
import { plural } from '../../../core/routing';
import { sheetOf, type SheetKey } from '../../../core/sheets/columns';
import { sourcesOf, writtenHere, type Use } from '../../../core/sheets/mapping';

/**
 * A supplier's table of ARINC 429 labels: one row is a parameter with its label, range, rate and bits, and nothing says
 * which message or bus it is of. The sheets of an import would take it apart in five readings, and have no place for a
 * word that is on no bus. Paste rows on the description of the unit takes the same table as it is (issue 385).
 */

export interface LabelSheet {
  /** Name of the sheet, or of the CSV file. */
  place: string;
  /** Row of the headings, as the spreadsheet numbers it. */
  heading: number;
  labels: number;
  columns: { /** Its place in the sheet, from 0. */ at: number; heading: string; kind: Kind }[];
  /** The table with its headings, for Paste rows. */
  text: string;
}

/** A cell as it is pasted. */
export const cellText = (c: GridCell | undefined): string => {
  // A number that the file shows as a date is no figure of this table.
  const x = c?.kind === 'date' ? 'a date' : c?.percent && typeof c.value === 'number' ? `${Number((c.value * 100).toPrecision(12))}%` : shown(c);
  return /["\t\r\n]/.test(x) ? `"${x.replace(/[\t\r\n]+/g, ' ').replaceAll('"', '""')}"` : x;
};
/** Such a table says which message, bus or LRU a row is of. The import has sheets for that. */
const PLACED = /^(msg|message|frame|bus|lru|device|transmitter|receiver|source|destination)\b/i;
const FIGURES: Kind[] = ['bits', 'ask', 'first', 'last', 'width', 'scale', 'rate', 'period', 'min', 'max', 'range'];

function inGrid(grid: Grid, place: string): LabelSheet | undefined {
  for (const at of grid.rows.slice(0, 20)) {
    const headings = at.cells.map((c) => shown(c).trim());
    if (headings.filter(Boolean).length < 4 || headings.some((x) => PLACED.test(x))) continue;
    // The headings stand again where the table goes on over a page.
    const again = headings.join('\n');
    const rows = grid.rows.filter((r) => r === at || (r.n > at.n && r.cells.map((c) => shown(c).trim()).join('\n') !== again));
    const wide = Math.max(...rows.map((r) => r.cells.length));
    const table = rows.map((r) => Array.from({ length: wide }, (_, i) => cellText(r.cells[i])).join('\t')).join('\n');
    const read = readPaste(table, true);
    const label = read.columns.indexOf('label');
    if (!read.heading || label < 0 || !read.columns.includes('name') || read.columns.filter((k) => FIGURES.includes(k)).length < 2) continue;
    const labels = read.rows.map((r) => (r[label] ?? '').trim()).filter(Boolean);
    // A label that cannot be one is marked in Paste rows. One of them does not make it another table.
    if (labels.filter((x) => /^0?[0-3]?[0-7]{1,2}$/.test(x)).length <= labels.length / 2) return undefined;
    const filled = (i: number) => rows.slice(1).some((r) => !isBlank(r.cells[i]));
    return { place, heading: at.n, labels: new Set(labels).size, text: table, columns: read.columns.flatMap((kind, i) => (filled(i) ? [{ at: i, heading: read.heading![i]?.trim() || `Column ${i + 1}`, kind }] : [])) };
  }
  return undefined;
}

/** The sheets of the files that are such a table. One that the workbench wrote never is. */
export function labelSheetsOf(files: ReadFile[]): (LabelSheet & { from: string })[] {
  const ours = writtenHere(files);
  return sourcesOf(files).flatMap(({ from, grid, place }) => { const got = ours(from) ? undefined : inGrid(grid, place); return got ? [{ ...got, from }] : []; });
}

/** What the import itself reads of such a sheet: "4 columns as Signals", and the headings that it does not read. */
export function readHere(sheet: LabelSheet & { from: string }, uses: readonly Use[]): { as: string[]; left: string[] } {
  const mine = uses.filter((u) => u.from === sheet.from && u.to);
  return {
    as: mine.map((u) => `${plural(Object.keys(u.columns).length, 'column')} as ${sheetOf(u.to as SheetKey).name}`),
    left: sheet.columns.filter((c) => !mine.some((u) => u.columns[c.at])).map((c) => c.heading),
  };
}

/** What becomes of a column in Paste rows. `left`: nothing is taken, and what to do about it. */
export function columnGoes({ heading, kind }: Pick<LabelSheet['columns'][number], 'heading' | 'kind'>): { to: string; left?: true } {
  if (kind === 'skip') {
    if (/accuracy|tolerance|error/i.test(heading)) return { left: true, to: 'Left out. The project has no place for the error that a supplier states. If the aircraft requires an accuracy, enter it at the signal, on Signals.' };
    if (/^sign/i.test(heading)) return { left: true, to: 'Left out. A number in a word always has its sign in bit 29, and the minimum says whether it goes below zero.' };
    return { left: true, to: 'Left out, unless you choose there what it is.' };
  }
  const to: Partial<Record<Kind, string>> = {
    name: 'Name of the signal', label: 'Label', unit: 'Unit', min: 'Minimum', max: 'Maximum', range: 'Minimum and maximum',
    rate: 'Rate, as it is sent. It does not become a requirement of the aircraft.', period: 'Rate, as it is sent. It does not become a requirement of the aircraft.',
    scale: 'Scale of the word, as it is sent. It does not become a requirement of the aircraft.',
    first: 'First data bit', last: 'Last data bit', width: 'Number of data bits', bits: 'Bits, from and to', ask: 'You are asked there whether it is a number of bits or a position.',
    sdi: 'SDI', ssm: 'SSM', type: 'Type', values: 'Values', offset: 'Offset',
  };
  return { to: to[kind] ?? 'Read' };
}

export interface PortChoice { key: string; label: string; type: DeviceType; port: PortType; target: Target; /** Its newest revision is released, so nothing is added to it. */ released: boolean; /** It sends something through the port already, with which a sheet can be compared. */ compares: boolean }
/** The ports of the descriptions that can send words. */
export function sendingPorts(d: InstanceDesign): PortChoice[] {
  return descriptionsOf(d).flatMap((x) => {
    const r = x.owner && newest(x.owner);
    return (x.type?.ports ?? []).filter((port) => takesWords(port)).map((port) => ({
      key: `${x.key} ${port.id}`, label: `${titleOf(x)}, ${port.id}`, type: x.type!, port, target: { ...targetOf(x, r?.id), tab: 'sends' }, released: r?.state === 'released', compares: !!r?.outputs.some((o) => o.ports.includes(port.id)),
    }));
  });
}

/** Rows on their way from a file to Paste rows. They are taken once, by the port that they are for. */
let brought: { type: string; port: string; text: string } | undefined;
export const bringRows = (type: string, port: string, rows: string): void => { brought = { type, port, text: rows }; };
export function takeRows(type: string | undefined): { port: string; text: string } | undefined {
  if (!brought || brought.type !== type) return undefined;
  const got = brought;
  brought = undefined;
  return got;
}
