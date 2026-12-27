import type { Message, Project, SignalBinding, SymbolList } from '../../../core/model/types';
import { once } from '../../../core/once';
import { list, plural } from '../../../core/routing';
import { valueOf } from '../../../core/bindings/bound';
import { isOf, type Cell } from '../../../core/bindings/cells';
import type { Column } from '../../../core/bindings/columns';
import { countUnits, haveText, type EndpointCount, type Tally } from '../../../core/bindings/counts';
import { BUILT_IN_TARGETS } from '../../../core/bindings/data';
import { isObserver } from '../../../core/bindings/edit';
import { judge, symbolListOf } from '../../../core/bindings/symbols';
import type { Code, Resolved } from '../../../core/bindings/resolve';
import { convert } from '../../../core/bindings/resolve/convert';
import { idOf, keyOf } from '../../../core/bindings/resolve/values';
import { isDiscrete, isNoPath, subjectOf, type GridRow } from '../../../core/bindings/rows';
import { tableGroups, type TableRow } from '../../../core/bindings/table';
import { isBinding, nameText, waitingAt, type Name } from '../../../core/bindings/waiting';

/**
 * The page of one software endpoint (issue 373, B2): its variables at every LRU, in groups. The rows are those of the
 * table on the page of an LRU, the numbers are those of counts.ts, and what is wrong is what the resolver finds.
 */

export interface EndpointRow {
  row: TableRow;
  /** The LRU, by name. */
  device: string;
  /** Absent for a discrete. */
  message?: Message;
  /** What the search looks in, in small letters. */
  text: string;
}

/** Whether a record is a name of this endpoint. One variable of the design can hold a name of each of those built in. */
export const isNameOf = (x: Name, target: string): boolean =>
  (isBinding(x) ? x.target === target : target === BUILT_IN_TARGETS[1].id ? !!x.simulation : target === BUILT_IN_TARGETS[0].id && !!x.variable);

const known = once((_: Project) => new Map<string, EndpointRow[]>());
/** Every row of every LRU, in the order of the project. Worked out once for each version of it. */
export function endpointRows(p: Project, column: Column): EndpointRow[] {
  const all = known(p);
  let own = all.get(column.target);
  if (!own) {
    all.set(column.target, (own = p.devices.flatMap((d) => tableGroups(p, d.id, [column]).flatMap((g) => g.rows.map((row): EndpointRow => {
      const [first] = row.rows;
      const names = [...row.rows.map((x) => column.read(p, x, column.fields[0].key)), ...waitingAt(p, first.value).flatMap((x) => (isNameOf(x.record, column.target) ? nameText(x.record) : []))];
      return { row, device: d.id, ...(g.message ? { message: g.message } : {}), text: [...names, subjectOf(first).name, subjectOf(first).id].join('\n').toLowerCase() };
    })))));
  }
  return own;
}

/** What a row can be listed for. The last three are asked for from Status. */
export type Show = 'all' | 'named' | 'open' | 'warning' | 'twice' | 'type' | 'waits' | 'list';
export type Facts = ReadonlySet<Show>;

/** One name for two values: written twice, both read and written, or two channels of a recorder. */
const TWICE: readonly Code[] = ['written-twice', 'read-and-written', 'channel-twice'];
const TYPE: readonly Code[] = ['type-mismatch', 'range-too-small'];

export interface Found {
  /** By the key of a row. */
  facts: Map<string, Facts>;
  /** How many rows there are for each. */
  counts: Record<Show, number>;
  /** Whether the resolver looked for names that are used twice: it does so where a configuration runs the endpoint. */
  looked: boolean;
}

/** What each row is listed for, by its cells and by what the resolver found of this endpoint. */
export function findIn(p: Project, column: Column, rows: EndpointRow[], cellOf: (row: GridRow, column: Column) => Cell, resolved: Resolved | undefined): Found {
  const { target } = column;
  const records = !!resolved?.recording.includes(target);
  const said = new Map<string, Resolved['diagnostics']>();
  for (const d of resolved?.diagnostics ?? []) {
    if (d.target !== target || !d.lru || !(TWICE.includes(d.code) || TYPE.includes(d.code))) continue;
    const key = d.discrete !== undefined ? JSON.stringify([d.lru, d.discrete]) : keyOf(d.lru, d.signal!, d.subscription);
    const own = said.get(key);
    if (own) own.push(d); else said.set(key, [d]);
  }
  const lrus = new Map(p.devices.map((d) => [d.id, idOf(d)]));
  const codesOf = (row: GridRow): Code[] => {
    if (!said.size) return [];
    if (isDiscrete(row)) return (said.get(JSON.stringify([lrus.get(row.device), row.discrete.id])) ?? []).map((d) => d.code);
    const v = valueOf(p, row);
    return (said.get(keyOf(v.device, v.signalId, v.subscriptionId)) ?? []).filter((d) => isOf(d, row)).map((d) => d.code);
  };
  const facts = new Map<string, Facts>();
  const names = symbolListOf(p, target);
  const counts: Record<Show, number> = { all: 0, named: 0, open: 0, warning: 0, twice: 0, type: 0, waits: 0, list: 0 };
  for (const { row } of rows) {
    const own = new Set<Show>(['all']);
    if (waitingAt(p, row.rows[0].value).some((x) => isNameOf(x.record, target))) own.add('waits');
    for (const x of row.rows) {
      const cell = cellOf(x, column);
      if (cell.path && !isNoPath(x)) own.add('named');
      if (cell.state === 'needed') own.add('open');
      if (cell.state === 'problem') own.add('warning');
      if (!cell.path) continue;
      if (names && !isNoPath(x) && against(p, column, names, x).length) own.add('list');
      const codes = codesOf(x);
      if (codes.some((c) => TWICE.includes(c))) own.add('twice');
      // The same function as the resolver asks, so that an LRU which no configuration runs as this endpoint is looked at too.
      const bound = records || isDiscrete(x) ? undefined : column.bound(p, x);
      if (codes.some((c) => TYPE.includes(c)) || (bound && convert(x.signal!, bound.bound, bound.kind).problems.some((y) => TYPE.includes(y.code)))) own.add('type');
    }
    facts.set(row.key, own);
    for (const k of own) counts[k] += 1;
  }
  return { facts, counts, looked: records || !!resolved?.lrus.some((x) => x.target === target) };
}

/* ---------- The list of names ---------- */

/** What a list of names says against the name of one row, as its cell and the resolver say it. */
function against(p: Project, column: Column, list: SymbolList, row: GridRow) {
  const bound = column.bound(p, row)?.bound;
  if (!bound) return [];
  const recorder = isObserver(p, column.target);
  const earlier = recorder ? (bound as Partial<SignalBinding>).alternates ?? [] : [];
  return judge(list, [bound.path, ...earlier], bound.type, !recorder && row.role === 'Receives');
}

/** How the variables of an endpoint stand against a list, counted as counts.ts counts them: for the preview of one. */
export function listStanding(p: Project, column: Column, list: SymbolList) {
  const out = { variables: 0, found: 0, missing: 0, readOnly: 0, type: 0 };
  for (const { row } of endpointRows(p, column)) {
    const [first] = row.rows;
    if (isNoPath(first)) continue;
    // A signal that is sent is one with all its paths, and each path that is received is its own.
    for (const unit of first.role === 'Sends' ? [row.rows] : row.rows.map((x) => [x])) {
      const byName = new Map<string, Set<string>>();
      for (const x of unit) {
        const name = column.read(p, x, column.fields[0].key);
        if (!name) continue;
        const codes = byName.get(name) ?? new Set<string>();
        for (const y of against(p, column, list, x)) codes.add(y.code);
        byName.set(name, codes);
      }
      for (const codes of byName.values()) {
        out.variables += 1;
        if (codes.has('name-not-listed')) out.missing += 1; else out.found += 1;
        if (codes.has('name-read-only')) out.readOnly += 1;
        if (codes.has('name-type-differs')) out.type += 1;
      }
    }
  }
  return out;
}

/* ---------- Groups ---------- */

export const GROUPINGS = ['LRU', 'Message', 'None'] as const;
export type Grouping = (typeof GROUPINGS)[number];

export interface PageGroup {
  key: string;
  /** Of a group for an LRU. */
  device?: string;
  /** Of a group for a message. With neither, the discretes, or all rows. */
  message?: Message;
  rows: EndpointRow[];
}
export const lruGroup = (device: string): string => `lru ${device}`;

export function groupedBy(rows: EndpointRow[], by: Grouping): PageGroup[] {
  if (by === 'None') return rows.length ? [{ key: 'all', rows }] : [];
  const groups = new Map<string, PageGroup>();
  for (const x of rows) {
    const key = by === 'LRU' ? lruGroup(x.device) : x.message ? `message ${x.message.id}` : 'discretes';
    const own = groups.get(key);
    if (own) own.rows.push(x);
    else groups.set(key, { key, rows: [x], ...(by === 'LRU' ? { device: x.device } : x.message ? { message: x.message } : {}) });
  }
  return [...groups.values()];
}

/** How a group stands: what its head says at the right, and whether it is folded away with others that have no variable. */
export interface Standing { variables: number; open: number; says: string; tone?: 'warn' | 'ok'; /** The LRU runs as the endpoint in the configuration, or no configuration is given. */ here: boolean }

const AWAY = { hardware: 'hardware in', off: 'off in', other: 'runs as another endpoint in' };
/**
 * "4 open in HIL bench, 2 not needed there", where not all without a variable count as open. Nothing for a recorder, of
 * which nothing is ever open.
 */
function notNeeded(c: Tally, configuration: string | undefined, recorder = false): string | undefined {
  const not = c.total - c.filled - c.open;
  return configuration === undefined || recorder || not <= 0 ? undefined : `${c.open} open in ${configuration}, ${not} not needed there`;
}
/** "7 of 9 signals have a variable", with why nothing is open where the configuration does not run the LRU as the endpoint. */
export function lruStanding(c: EndpointCount, configuration: string | undefined): Standing {
  const { variables, open, runs } = c;
  const away = configuration !== undefined && runs in AWAY ? `${AWAY[runs as keyof typeof AWAY]} ${configuration}` : undefined;
  const says = [c.total ? haveText(c) : 'no path yet', away, runs === 'here' ? notNeeded(c, configuration) : undefined].filter(Boolean).join(' · ');
  return { variables, open, says, tone: open ? 'warn' : c.total && c.filled === c.total ? 'ok' : undefined, here: !away };
}
export function groupStanding(p: Project, column: Column, g: PageGroup, cellOf: (row: GridRow, column: Column) => Cell, configuration?: string): Standing {
  const c = countUnits(p, column, g.rows.map((x) => x.row.rows), cellOf);
  const rest = notNeeded(c, configuration, isObserver(p, column.target));
  const says = [c.variables ? plural(c.variables, 'variable') : 'no variable', rest ?? (c.open ? `${c.open} open` : '')].filter(Boolean).join(' · ');
  return { variables: c.variables, open: c.open, says, tone: c.open ? 'warn' : c.total && c.filled === c.total ? 'ok' : undefined, here: true };
}

/** "sends 9 signals, receives on 32 paths" */
export const carriesText = (c: EndpointCount): string =>
  [c.sends.total ? `sends ${plural(c.sends.total, 'signal')}` : '', c.receives.total ? `receives on ${plural(c.receives.total, 'path')}` : ''].filter(Boolean).join(', ');

/** So many rows of a long group are drawn at first. */
export const FEW = 10;
/** The first rows of a group: those with a variable before the open ones, each in its place, and always those in `must`. */
export function firstRows(rows: EndpointRow[], facts: Map<string, Facts>, must: (x: EndpointRow) => boolean): EndpointRow[] {
  if (rows.length <= FEW + 1) return rows;
  const chosen = new Set(rows.filter(must));
  for (const first of [true, false]) for (const x of rows) {
    if (chosen.size >= FEW) break;
    if (facts.get(x.row.key)!.has('named') === first) chosen.add(x);
  }
  return rows.filter((x) => chosen.has(x));
}

/** "29 more open paths of EICAS, in AIR_DATA, Backup_Fuel_Quantity and 3 more messages." */
export function moreText(g: PageGroup, left: EndpointRow[], facts: Map<string, Facts>): string {
  const open = left.filter((x) => facts.get(x.row.key)!.has('open')).length;
  const roles = new Set(left.map((x) => x.row.rows[0].role));
  const what = roles.size > 1 ? 'row' : roles.has('Sends') ? 'signal' : 'path';
  const count = open === left.length ? plural(open, `more open ${what}`) : plural(left.length, `more ${what}`);
  const of = g.device ?? g.message?.name;
  const messages = [...new Set(left.flatMap((x) => x.message?.name ?? []))];
  const named = messages.length > 3 ? [...messages.slice(0, 2), `${messages.length - 2} more messages`] : messages;
  return `${count}${of ? ` of ${of}` : ''}${g.device && named.length ? `, in ${list(named)}` : ''}${open && open < left.length ? `, ${open} of them open` : ''}.`;
}
