import { toCsv } from '../../../core/csv';
import { plainName } from '../../../core/newSignal';
import { FIELD, HOW, kindOf, type Comparison, type Difference, type Gone, type RowResult } from '../../../core/supplier/compare';
import type { Held } from '../../../core/supplier/held';

/** The differences as one list: rows of the sheet, and signals that it does not list. */

export type Entry = { key: string; row: RowResult; gone?: undefined } | { key: string; gone: Gone; row?: undefined };
export const FILTERS = ['settle', 'rename', 'encoding', 'rate', 'documentation', 'new', 'gone', 'kept', 'noted', 'same', 'all'] as const;
export type Filter = (typeof FILTERS)[number];
export const FILTER: Record<Filter, string> = { settle: 'To settle', rename: 'Renamed', encoding: 'Encoding', rate: 'Rate', documentation: 'Text', new: 'New', gone: 'Not listed', kept: 'Kept', noted: 'Not taken over', same: 'No change', all: 'All' };
/** Those of which many can be answered at once by keeping or taking a value. */
export const BY_VALUE: Filter[] = ['rename', 'encoding', 'rate', 'documentation'];

export const entriesOf = (c: Comparison): Entry[] => [...c.gone.map((gone): Entry => ({ key: `gone ${gone.held.key}`, gone })), ...c.rows.map((row): Entry => ({ key: `row ${row.row.key}`, row }))];

/** What a list is of stays true once it is answered, so that a row does not go from under the hand that answers it. */
export function isIn(x: Entry, f: Filter, wrong: ReadonlySet<string>): boolean {
  if (f === 'all') return true;
  if (x.gone) return f === 'gone' || (f === 'settle' && (!x.gone.earlier || wrong.has(x.gone.held.key))) || (f === 'kept' && x.gone.is === 'keep');
  const { state, question, differences, row, held } = x.row;
  // A row that was new stays where it was answered.
  const left = x.row.fresh || (x.row.left?.needed && x.row.left.earlier === undefined);
  if (f === 'settle') return !!question || left || state === 'new' || differences.some((d) => d.field !== 'deviation' && !d.earlier) || wrong.has(row.key) || (!!held && wrong.has(held.key));
  if (f === 'new' && left) return true;
  if (f === 'new' || f === 'same') return state === f || (f === 'same' && (state === 'repeat' || state === 'out'));
  if (f === 'noted') return x.row.read.notes.length > 0;
  if (f === 'kept') return differences.some((d) => d.is === 'keep');
  return f !== 'gone' && differences.some((d) => kindOf(d.field) === f && d.field !== 'deviation' && !d.earlier);
}

/** Whether a person still has to say something of it. */
export const isOpen = (x: Entry, wrong: ReadonlySet<string>): boolean => (x.gone ? x.gone.is === 'open' || wrong.has(x.gone.held.key) : x.row.state === 'open' || wrong.has(x.row.row.key) || (!!x.row.held && wrong.has(x.row.held.key)));

export function find(entries: Entry[], text: string): Entry[] {
  const wanted = plainName(text);
  if (!wanted) return entries;
  const names = (h: Held | undefined) => (h ? [h.signal.name, h.called, h.signal.id, h.cells.label ?? h.cells.address ?? ''] : []);
  return entries.filter((x) => [...names(x.gone?.held ?? x.row?.held), ...(x.row ? [x.row.row.name, x.row.row.id, x.row.read.cells.label ?? x.row.read.cells.address ?? ''] : [])].some((t) => plainName(t).includes(wanted)));
}

const STATE = { open: 'To settle', new: 'New', changed: 'Changed', kept: 'Kept', same: 'No change', repeat: 'Repeated row', out: 'Left out' } as const;
export const stateOf = (x: Entry): string => (x.gone ? { remove: 'Removed', keep: 'Kept', open: 'Not listed' }[x.gone.is] : STATE[x.row.state]);
export const DECISION: Record<Difference['is'], string> = { take: 'Taken', keep: 'Kept', open: 'To settle' };

/** The comparison as a file for beside the workbook, with the row and the ID of the supplier as the project keeps them. */
export function comparisonCsv(c: Comparison, about: { file: string; sheet: string; sum: string; document: string; revision: string; date: string; port: string }): string {
  const head = ['Document', 'Document revision', 'File', 'SHA-256', 'Read on', 'Sheet', 'Row', 'Page', 'ID of the supplier', 'Name in the sheet', 'Port', 'Signal ID', 'Signal', 'Matched', 'State', 'What', 'In the project', 'In the sheet', 'Decision', 'Reason', 'Notes'];
  const of = [about.document, about.revision, about.file, about.sum, about.date, about.sheet];
  const lines = entriesOf(c).flatMap((x): string[][] => {
    if (x.gone) return [[...of, '', '', '', '', about.port, x.gone.held.signal.id, x.gone.held.signal.name, '', stateOf(x), '', '', '', '', x.gone.reason ?? '', '']];
    const { row, held, how, differences, read, uses, left } = x.row;
    const start = [...of, String(row.n), row.page ?? '', row.id, row.name, about.port, held?.signal.id ?? uses?.id ?? '', held?.signal.name ?? uses?.name ?? '', how ? HOW[how] : '', stateOf(x)];
    const notes = read.notes.join(' ');
    return differences.length ? differences.map((d) => [...start, FIELD[d.field], d.before, d.after, DECISION[d.is], d.reason ?? '', notes]) : [[...start, '', '', '', '', left?.reason ?? '', notes]];
  });
  return toCsv([head, ...lines]);
}
