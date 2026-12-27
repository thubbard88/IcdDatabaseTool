import type { Project } from './model/types';
import type { AnalogDelay } from './analogDelay';
import { hasDelay, type DelayStatus, type ReceiverDelay } from './endToEndDelay';
import { frameAddress, frameName } from './frames';
import { sendersOf } from './connections';
import { methodLabel } from './sampling';
import { text } from './catalogue';
import { sourceOf } from './sources';
import { refKey, refOf } from './timingSelection';
import { outcomeWords } from './verdict';

/**
 * Search, grouping, filters and sorting for the list of receiver delays.
 * Nothing here works out a delay: a row is one result of the timing model with
 * the words it can be found by, and delayRows() is the only place that reads it.
 */

/** One signal × realization × frame × receiver. */
export interface DelayRow {
  /** Made of stable IDs, so it still means the same path after an edit. */
  key: string;
  signal: { id: string; name: string };
  message: { id: string; name: string };
  subsystem: { id: string; name: string };
  /** Who sends it, where the signal has several sources of one kind. */
  source?: string;
  /** Every publisher that can send on this bus. */
  publishers: readonly string[];
  receiver: string;
  bus: string;
  /** Label and address, or the frame ID when it has neither. */
  frame: string;
  status: DelayStatus;
  /** The known delay is over the end-to-end limit. Not said of an overloaded path, which has no delay to compare. */
  late: boolean;
  /** The bus time is an estimate, whatever else is known. */
  estimated: boolean;
  /** Unrounded. Absent while incomplete or overloaded. */
  delayMs?: number;
  /** Without a limit there is no margin and no verdict. */
  marginMs?: number;
  limitMs?: number;
  /** Of the part that is known, to put incomplete paths in order. */
  knownDelayMs?: number;
  knownMarginMs?: number;
  /** Everything the search looks in, in lower case. */
  words: string;
  detail: ReceiverDelay | AnalogDelay;
}

export const isAnalogDelay = (r: ReceiverDelay | AnalogDelay): r is AnalogDelay => 'kind' in r;

/** Made of stable IDs, as refKey() is for a path on a bus. */
export const analogKey = (r: AnalogDelay) => `${r.item.realization.id}/${r.channel.id}/${r.receiver}`;

/** A row for each receiver of an analog channel whose signal has a specified delay or an end-to-end limit. */
function analogRows(p: Project, results: AnalogDelay[]): DelayRow[] {
  return results.flatMap((r): DelayRow[] => {
    const { signal, message, bus, channel } = r.item;
    if (!signal || !message || !hasDelay(signal)) return [];
    const subsystem = p.subsystems.find((x) => x.id === message.subsystemId);
    const publisher = channel.source.device;
    const source = sourceOf(p, message.id);
    return [{
      key: analogKey(r), signal, message, subsystem: { id: subsystem?.id ?? '', name: subsystem?.name ?? 'No subsystem' }, ...(source === undefined ? {} : { source }),
      publishers: [publisher], receiver: r.receiver, bus: bus.name, frame: channel.id,
      status: r.status, late: r.late && r.status !== 'overloaded', estimated: r.byEstimate,
      delayMs: r.worstMs, marginMs: r.marginMs, limitMs: r.limitMs, knownDelayMs: r.knownDelayMs, knownMarginMs: r.knownMarginMs,
      words: [signal.name, signal.id, message.name, message.id, publisher, r.receiver, bus.name, channel.id, 'analog'].join(' ').toLowerCase(),
      detail: r,
    }];
  });
}

export function delayRows(p: Project, results: ReceiverDelay[], analog: AnalogDelay[] = []): DelayRow[] {
  /** What the receivers of one path share. */
  const shared = new Map<ReceiverDelay['path'], Pick<DelayRow, 'subsystem' | 'source' | 'publishers' | 'frame'>>();
  const rows = results.map((r) => {
    const { signal, message, realization, bus, frame } = r.path;
    let s = shared.get(r.path);
    if (!s) {
      const subsystem = p.subsystems.find((x) => x.id === message.subsystemId);
      s = {
        subsystem: { id: subsystem?.id ?? '', name: subsystem?.name ?? 'No subsystem' },
        ...(r.path.source === undefined ? {} : { source: r.path.source }),
        publishers: sendersOf(p, realization),
        frame: [...new Set([frameName(bus, frame), frameAddress(bus, frame)])].filter(Boolean).join(' · ') || frame.id,
      };
      shared.set(r.path, s);
    }
    return {
      ...s, key: refKey(refOf(r)), signal, message, receiver: r.receiver, bus: bus.name,
      status: r.status, late: r.late && r.status !== 'overloaded', estimated: r.byEstimate,
      delayMs: r.worstMs, marginMs: r.marginMs, limitMs: r.limitMs, knownDelayMs: r.knownDelayMs, knownMarginMs: r.knownMarginMs,
      words: [signal.name, signal.id, message.name, message.id, ...s.publishers, r.receiver, bus.name, frame.id, s.frame, methodLabel(r.sampling.choice)].join(' ').toLowerCase(),
      detail: r,
    };
  });
  return [...rows, ...analogRows(p, analog)];
}

export type GroupKey = 'receiver' | 'signal' | 'subsystem' | 'publisher' | 'message' | 'bus' | 'status' | 'none';
export type SortKey = 'signal' | 'message' | 'bus' | 'receiver' | 'delay' | 'limit' | 'margin' | 'status';
export type StatusFilter = 'all' | 'late' | 'overloaded' | 'incomplete' | 'within' | 'nolimit';

export interface DelayView {
  search: string;
  status: StatusFilter;
  /** Only paths whose bus time is an estimate. Combines with `status`. */
  estimated: boolean;
  group: GroupKey;
  sort: SortKey;
  descending: boolean;
  /** Keys of the rows showing their detail. */
  expanded: ReadonlySet<string>;
  /** Groups closed by hand, by groupId(). */
  collapsed: ReadonlySet<string>;
  /** Groups closed since the search last changed. A search opens every match, and leaves `collapsed` for when it is cleared. */
  closedInSearch: ReadonlySet<string>;
}

export const DEFAULT_VIEW: DelayView = {
  search: '', status: 'all', estimated: false, group: 'receiver', sort: 'margin', descending: false,
  expanded: new Set(), collapsed: new Set(), closedInSearch: new Set(),
};

/** Complete, with a limit, and not over it. An estimate counts here but is always labelled as one. */
export const isWithin = (r: DelayRow) => r.limitMs !== undefined && !r.late && (r.status === 'bounded' || r.status === 'estimated');

const passes = (r: DelayRow, status: StatusFilter) => {
  switch (status) {
    case 'late': return r.late;
    case 'overloaded': return r.status === 'overloaded';
    case 'incomplete': return r.status === 'incomplete';
    case 'within': return isWithin(r);
    case 'nolimit': return r.limitMs === undefined;
    default: return true;
  }
};

/** Every word must appear somewhere, as in the signal catalogue. */
export function searchRows<T extends Pick<DelayRow, 'words'>>(rows: T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => words.every((w) => r.words.includes(w))) : rows;
}

type Filters = Pick<DelayView, 'search' | 'status' | 'estimated'>;

export const isFiltered = (v: Filters) => v.search.trim() !== '' || v.status !== 'all' || v.estimated;

export function filterRows(rows: DelayRow[], v: Filters): DelayRow[] {
  return searchRows(rows, v.search).filter((r) => passes(r, v.status) && (!v.estimated || r.estimated));
}

/**
 * The number on each chip: what pressing it would list, with the search and the
 * other filter as they are. A late path with a missing input counts under both
 * Late and Incomplete, so the chips can add up to more than All.
 */
export function filterCounts(rows: DelayRow[], v: Filters): Record<StatusFilter | 'estimated', number> {
  const found = searchRows(rows, v.search);
  const base = v.estimated ? found.filter((r) => r.estimated) : found;
  const count = (status: StatusFilter) => base.filter((r) => passes(r, status)).length;
  return {
    all: base.length, late: count('late'), overloaded: count('overloaded'), incomplete: count('incomplete'), within: count('within'), nolimit: count('nolimit'),
    estimated: found.filter((r) => r.estimated && passes(r, v.status)).length,
  };
}

export interface Summary {
  paths: number;
  signals: number;
  late: number;
  overloaded: number;
  incomplete: number;
  /** The row with the smallest finite margin. */
  tightest?: DelayRow;
}

export function summarize(rows: DelayRow[]): Summary {
  const count = (test: (r: DelayRow) => boolean) => rows.filter(test).length;
  return {
    paths: rows.length,
    signals: new Set(rows.map((r) => r.signal.id)).size,
    late: count((r) => r.late), overloaded: count((r) => r.status === 'overloaded'), incomplete: count((r) => r.status === 'incomplete'),
    tightest: rows.reduce<DelayRow | undefined>((a, r) => (r.marginMs !== undefined && (!a || r.marginMs < a.marginMs!) ? r : a), undefined),
  };
}

export interface DelayGroup {
  /** ID of what the group stands for, not its title: two signals can share a name. */
  key: string;
  title: string;
  rows: DelayRow[];
  summary: Summary;
}

/** The one group a path belongs to, whatever the grouping, so that regrouping never changes the total. */
const STATUSES = ['Failed, late', 'Failed, overloaded', 'Unassessed, incomplete', 'Estimated within limit', 'Verified within limit', 'N/A, no end-to-end limit'];
const statusTitle = (r: DelayRow) => (r.late ? STATUSES[0] : r.status === 'overloaded' ? STATUSES[1] : r.status === 'incomplete' ? STATUSES[2] : r.limitMs === undefined ? STATUSES[5] : r.estimated ? STATUSES[3] : STATUSES[4]);

function groupOf(r: DelayRow, by: GroupKey): { key: string; title: string } {
  const same = (x: string) => ({ key: x, title: x });
  switch (by) {
    case 'receiver': return same(r.receiver);
    case 'signal': return { key: r.signal.id, title: `${r.signal.name} (${r.signal.id})` };
    case 'message': return { key: r.message.id, title: `${r.message.name}${r.source === undefined ? '' : ` from ${r.source}`} (${r.message.id})` };
    case 'subsystem': return { key: r.subsystem.id, title: r.subsystem.name };
    case 'publisher': return { key: r.publishers.join('|'), title: r.publishers.join(', ') || 'No publisher' };
    case 'bus': return same(r.bus);
    case 'status': return same(statusTitle(r));
    default: return same('');
  }
}

/** Keys in the order their groups should appear: the project's own, as in the signal catalogue. Others follow by name. */
export function groupOrder(p: Project, by: GroupKey): string[] {
  switch (by) {
    case 'subsystem': return p.subsystems.map((s) => s.id);
    case 'receiver': case 'publisher': return p.devices.map((d) => d.id);
    case 'bus': return p.buses.map((b) => b.name);
    case 'status': return STATUSES;
    default: return [];
  }
}

/** Overloaded first, then incomplete, then everything with a figure. */
const flag = (r: DelayRow) => (r.status === 'overloaded' ? 0 : r.status === 'incomplete' ? 1 : 2);

/** Paths with no limit come after those with one, longest delay first. */
function byLimit(a: DelayRow, b: DelayRow, then: () => number): number {
  if (a.limitMs !== undefined && b.limitMs !== undefined) return then();
  if (a.limitMs === undefined && b.limitMs === undefined) return byFigure(a, b, 'delayMs', 'knownDelayMs', true);
  const [x, y] = [a, b].map((r) => (r.status === 'overloaded' ? 0 : r.limitMs === undefined ? 2 : 1));
  return x - y;
}

/** On raw figures. Paths without one lead when the smallest margin is wanted first, and otherwise come last. */
function byFigure(a: DelayRow, b: DelayRow, of: 'delayMs' | 'marginMs', known: 'knownDelayMs' | 'knownMarginMs', descending: boolean): number {
  const flip = descending ? -1 : 1;
  const [x, y] = [flag(a), flag(b)];
  if (x !== y) return of === 'marginMs' && !descending ? x - y : y - x;
  return flip * ((a[of] ?? a[known] ?? 0) - (b[of] ?? b[known] ?? 0));
}

function compare(a: DelayRow, b: DelayRow, sort: SortKey, descending: boolean): number {
  const flip = descending ? -1 : 1;
  switch (sort) {
    case 'signal': return flip * text(a.signal.name, b.signal.name);
    case 'message': return flip * (text(a.message.name, b.message.name) || text(a.frame, b.frame));
    case 'bus': return flip * text(a.bus, b.bus);
    case 'receiver': return flip * text(a.receiver, b.receiver);
    case 'limit': return byLimit(a, b, () => flip * (a.limitMs! - b.limitMs!));
    case 'delay': return byFigure(a, b, 'delayMs', 'knownDelayMs', descending);
    case 'status': return flip * (STATUSES.indexOf(statusTitle(a)) - STATUSES.indexOf(statusTitle(b)));
    default: return byLimit(a, b, () => byFigure(a, b, 'marginMs', 'knownMarginMs', descending));
  }
}

/** Filters, groups and sorts. Each path is in exactly one group. */
export function arrange(rows: DelayRow[], v: Filters & Pick<DelayView, 'group' | 'sort' | 'descending'>, order: string[] = []): DelayGroup[] {
  const groups = new Map<string, Omit<DelayGroup, 'summary'>>();
  for (const row of filterRows(rows, v)) {
    const { key, title } = groupOf(row, v.group);
    const group = groups.get(key);
    if (group) group.rows.push(row);
    else groups.set(key, { key, title, rows: [row] });
  }
  const rank = new Map(order.map((key, i) => [key, i]));
  const last = order.length;
  return [...groups.values()]
    .sort((a, b) => (rank.get(a.key) ?? last) - (rank.get(b.key) ?? last) || text(a.title, b.title))
    .map((g) => ({
      ...g,
      rows: g.rows.sort((a, b) => compare(a, b, v.sort, v.descending) || text(a.signal.name, b.signal.name) || text(a.key, b.key)),
      summary: summarize(g.rows),
    }));
}

/** Closing FCC-A as a receiver does not close it as a publisher. */
export const groupId = (by: GroupKey, key: string) => `${by}:${key}`;

const searching = (v: Pick<DelayView, 'search'>) => v.search.trim() !== '';
const closedKeys = (v: DelayView) => (searching(v) ? v.closedInSearch : v.collapsed);
const withClosed = (v: DelayView, closed: ReadonlySet<string>): DelayView => (searching(v) ? { ...v, closedInSearch: closed } : { ...v, collapsed: closed });
const toggled = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

export const isOpen = (v: DelayView, key: string) => v.group === 'none' || !closedKeys(v).has(groupId(v.group, key));
export const toggleGroup = (v: DelayView, key: string) => withClosed(v, toggled(closedKeys(v), groupId(v.group, key)));
export const toggleRow = (v: DelayView, key: string): DelayView => ({ ...v, expanded: toggled(v.expanded, key) });

/** Opens or closes the groups listed, leaving the others as they were. */
export function setGroups(v: DelayView, keys: string[], open: boolean): DelayView {
  const next = new Set(closedKeys(v));
  for (const key of keys) {
    if (open) next.delete(groupId(v.group, key));
    else next.add(groupId(v.group, key));
  }
  return withClosed(v, next);
}

export const setSearch = (v: DelayView, search: string): DelayView => ({ ...v, search, closedInSearch: new Set() });
export const clearFilters = (v: DelayView): DelayView => ({ ...setSearch(v, ''), status: 'all', estimated: false });
export const sortBy = (v: DelayView, sort: SortKey): DelayView => ({ ...v, sort, descending: v.sort === sort ? !v.descending : false });

const figure = (n: number) => {
  const size = Math.abs(n);
  // Enough decimals that a value just off zero does not read as zero.
  const digits = [2, 3, 4].find((d) => Number(size.toFixed(d)) > 0) ?? 2;
  return size.toFixed(digits);
};
/** "−11.30", "+8.70", "0.00" */
export const signedFigure = (ms: number) => (ms < 0 ? '−' : ms > 0 ? '+' : '') + figure(ms);

/** "2 paths", "1 late", "minimum margin −11.30 ms": what a group's heading says after its title. */
export function summaryParts(s: Summary): { text: string; tone?: 'warn' | 'error' }[] {
  return [
    { text: `${s.paths} ${s.paths === 1 ? 'path' : 'paths'}` },
    ...(s.late ? [{ text: `${s.late} late`, tone: 'error' as const }] : []),
    ...(s.overloaded ? [{ text: `${s.overloaded} overloaded`, tone: 'error' as const }] : []),
    ...(s.incomplete ? [{ text: `${s.incomplete} incomplete`, tone: 'warn' as const }] : []),
    ...(s.tightest ? [{ text: `minimum margin ${signedFigure(s.tightest.marginMs!)} ms${s.tightest.estimated ? ' by estimate' : ''}` }] : []),
  ];
}

/** The result in words, and separately how far it can be trusted. */
export const verdict = (r: DelayRow) => outcomeWords(r);
export const basis = (r: DelayRow) =>
  (r.status === 'overloaded' ? (isAnalogDelay(r.detail) ? 'A converter cannot keep up' : 'No limit on the bus time') : r.status === 'incomplete' ? (r.estimated ? 'Known part only, estimated' : 'Known part only') : r.estimated ? 'Estimated' : 'Bounded');
