import type { Message, Project } from '../../../core/model/types';
import { list, plural } from '../routing';
import { rowsOfLru } from './cells';
import type { Column } from './columns';
import { isDiscrete, isNoPath, type GridRow } from './rows';

/**
 * The rows of the table of software variables, for the page of an LRU and for that of an endpoint: the path rows of an LRU
 * (rows.ts), put together by message. A signal that is sent is one row with all its paths, as a sender says it once. A
 * signal that is received has a row for each path, as each needs a name of its own.
 */

/** What stands in one column: one name, for one path or for several that all have it. */
export interface TableCell {
  column: Column;
  /** The paths that it stands for. */
  rows: GridRow[];
  /** Every path of the same row of the table, in their order. */
  all: GridRow[];
  /** Over how many lines of the row it goes. */
  span: number;
}

/** A line of the table: the paths that it names, and the cells that begin in it. A cell of an earlier line goes on where there is none. */
export interface TableLine { paths: GridRow[]; cells: (TableCell | undefined)[] }

export interface TableRow {
  key: string;
  /** Its paths, the first for all that they have in common. */
  rows: [GridRow, ...GridRow[]];
  /** One, or one for each path where an endpoint shown has another name on each, or a name on some. */
  lines: TableLine[];
}

export type GroupKind = 'sends' | 'receives' | 'discretes';
export interface TableGroup {
  key: string;
  kind: GroupKind;
  device: string;
  /** Absent for the discretes. */
  message?: Message;
  rows: TableRow[];
}

/** Whether these paths have one name in the column, with the same type and the like, or have none. */
export function sameName(p: Project, rows: GridRow[], column: Column): boolean {
  const said = (row: GridRow) => JSON.stringify([column.fields[0].key, ...column.details].map((f) => column.read(p, row, f)));
  return rows.every((row) => said(row) === said(rows[0]));
}

export function tableRow(p: Project, rows: [GridRow, ...GridRow[]], columns: Column[]): TableRow {
  const whole = columns.map((c) => sameName(p, rows, c));
  const key = rows.length > 1 ? rows[0].value : rows[0].key;
  if (whole.every(Boolean)) return { key, rows, lines: [{ paths: rows, cells: columns.map((column) => ({ column, rows, all: rows, span: 1 })) }] };
  return {
    key, rows,
    lines: rows.map((row, i) => ({
      paths: [row],
      cells: columns.map((column, c) => (whole[c] ? (i ? undefined : { column, rows, all: rows, span: rows.length }) : { column, rows: [row], all: rows, span: 1 })),
    })),
  };
}

/** The rows of one LRU, by name, with the columns shown. A group that would be empty is not there. */
export function tableGroups(p: Project, device: string, columns: Column[]): TableGroup[] {
  const groups = new Map<string, TableGroup & { units: Map<string, [GridRow, ...GridRow[]]> }>();
  /** The group that each signal that is sent stands in. */
  const under = new Map<string, string>();
  for (const row of rowsOfLru(p, device)) {
    const kind: GroupKind = isDiscrete(row) ? 'discretes' : row.role === 'Sends' ? 'sends' : 'receives';
    // A signal that is sent in several messages stands under the first, with all its paths.
    const message = row.messages[0];
    const key = (kind === 'sends' && under.get(row.value)) || `${kind} ${kind === 'discretes' ? '' : message.id}`;
    if (kind === 'sends') under.set(row.value, key);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key: `${device} ${key}`, kind, device, ...(message ? { message } : {}), rows: [], units: new Map() }));
    const unit = kind === 'sends' ? row.value : row.key;
    const own = group.units.get(unit);
    if (own) own.push(row); else group.units.set(unit, [row]);
  }
  const order: GroupKind[] = ['sends', 'receives', 'discretes'];
  return [...groups.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    .map(({ units, ...g }) => ({ ...g, rows: [...units.values()].map((rows) => tableRow(p, rows, columns)) }));
}

/** "6 signals, each on CAN-A and on A429-TX3", "3 signals on CAN-A", or only how many where they differ. */
export function groupSays(g: TableGroup): string {
  if (g.kind === 'discretes') return plural(g.rows.length, 'discrete');
  const signals = new Map<string, Set<string>>();
  for (const row of g.rows.flatMap((x) => x.rows)) {
    const own = signals.get(row.value) ?? new Set<string>();
    if (row.path) own.add(row.path.bus);
    signals.set(row.value, own);
  }
  const [first, ...more] = [...signals.values()].map((x) => [...x]);
  const said = plural(signals.size, 'signal');
  if (!first.length || more.some((x) => x.join('\n') !== first.join('\n'))) return said;
  return `${said}${first.length > 1 && more.length ? ', each' : ''} ${list(first.map((bus) => `on ${bus}`))}`;
}

/** Which kinds an LRU has none of, in one sentence, or nothing. */
export function missingSays(device: string, groups: TableGroup[]): string {
  const none = (['sends', 'receives', 'discretes'] as const).filter((k) => !groups.some((g) => g.kind === k));
  if (!none.length) return '';
  const verbs = { sends: 'sends no message', receives: 'receives no message', discretes: 'has no discrete' };
  const heads = { sends: 'Sends', receives: 'Receives', discretes: 'Discretes' };
  const under = none.map((k) => heads[k]);
  return `${device} ${list(none.map((k) => verbs[k]))}, so there is nothing under ${under.length > 1 ? `${under.slice(0, -1).join(', ')} or ${under.at(-1)}` : under[0]}.`;
}

/** What the head over the paths says. */
export const pathsHead = (groups: TableGroup[]): string => {
  const [sends, reads] = [groups.some((g) => g.rows.some((r) => r.rows[0].role === 'Sends')), groups.some((g) => g.rows.some((r) => r.rows[0].role === 'Receives'))];
  return sends && reads ? 'Sent or received on' : reads ? 'Received on' : 'Sent on';
};

/** The one line of a row that nothing carries has no path to name. */
export const hasPath = (row: TableRow): boolean => !isNoPath(row.rows[0]);
