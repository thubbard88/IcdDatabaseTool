import type { Discrete, Message, Project, Signal, SoftwareMapping } from '../../../core/model/types';
import { deviceMessages } from '../coverage';
import { list, publishersOf } from '../routing';
import { isApart } from '../signalCatalogue';
import { mappingFor, otherSources, subscriptionOf } from '../sources';
import { pathsOfLru, placeOf, type Missing, type SignalPath } from './paths';
import { pathText } from './pathText';
import { portWithId } from './fixPaths';
import { once } from '../once';
import { isBinding, waitingAt } from './waiting';
import { FIELDS, pathForNew, withoutEmpty, withOwnMapping, type MappingField } from './ofSource';

/**
 * A value of one LRU: a signal it sends, however many messages carry it, or one it receives by one subscription. With a
 * `path` it is one row of Signal bindings (docs/design/signal-bindings.md, section 4), and whoever reads or writes a name
 * for it does so for that path alone.
 */
export interface ValueRow {
  /** The same as long as the value is there. */
  key: string;
  device: string;
  signal: Signal;
  role: 'Sends' | 'Receives';
  /** The messages that carry it. Several only for a value that is sent. */
  messages: Message[];
  /** Who sends it, for a value that is received. */
  from?: string;
  /** What the flight software of the LRU calls it. */
  mapping?: SoftwareMapping;
  path?: SignalPath;
}

/** A row of the page: one path, or one line for a value that nothing carries yet. */
export interface PathRow extends ValueRow {
  /** The key of its value, by which rows are grouped. */
  value: string;
  /** The path in words. Empty without one. */
  where: string;
  /** How many paths the value has. */
  among: number;
  /** Set without a path: what a fault in the wiring takes away. No name can be entered there. */
  noPath?: { missing: Missing[] };
}
/** A discrete at one of its two ends. It is no signal: it has no type, unit or path, and its names say the discrete. */
export interface DiscreteRow {
  /** The LRU and the discrete, for both. */
  key: string;
  value: string;
  device: string;
  discrete: Discrete;
  role: 'Sends' | 'Receives';
  /** The discrete link, by name. */
  link: string;
  /** The LRU at the other end, and that one again for a value that is received. */
  to: string;
  from?: string;
  /** The link and the other end, in words. */
  where: string;
  among: 1;
  messages: Message[];
  /** What the flight software and the simulation of the LRU call it. */
  mapping?: SoftwareMapping;
  signal?: never;
  path?: never;
}
/** A row of the grid. */
export type GridRow = PathRow | DiscreteRow;
export type AnyRow = ValueRow | DiscreteRow;
export const isDiscrete = (row: AnyRow): row is DiscreteRow => 'discrete' in row;
/** The signal or discrete that a row is of, for its name and ID. */
export const subjectOf = (row: AnyRow): { id: string; name: string } => (isDiscrete(row) ? row.discrete : row.signal);

export const isNoPath = (row: AnyRow): boolean => 'noPath' in row && row.noPath !== undefined;

/** By the name of the port: one that was just made gets its ID with the first name that is entered for it, and its row stays the same. */
export const rowKeyOf = ({ device, signalId, subscriptionId, frameId, portName, port }: SignalPath): string => JSON.stringify([device, signalId, subscriptionId ?? '', frameId, portName ?? port ?? '']);

const known = once((_: Project) => new Map<string, PathRow[]>());
/** The rows of one LRU: each path of each value, in the order of Routing, and a line for each value without one. */
export function pathRows(p: Project, device: string): PathRow[] {
  const all = known(p);
  let own = all.get(device);
  if (!own) {
    all.set(device, (own = pathsOfLru(p, device).flatMap(({ value, paths }): PathRow[] => {
      const base = { ...value.row, value: value.key, among: paths.length };
      if (paths.length) {
        return paths.map((path, i) => ({ ...base, key: paths.findIndex((x) => rowKeyOf(x) === rowKeyOf(path)) === i ? rowKeyOf(path) : path.key, path, where: pathText(p, path), mapping: mappingFor(p, path), messages: value.messages.filter((m) => m.id === path.messageId) }));
      }
      // With a target, so that it is asked for this source alone.
      const place = placeOf(p, { device: value.lru, signalId: value.signal.id, subscriptionId: value.subscription, target: '' });
      const mapping = waitingAt(p, value.key).map((x) => x.record).find((x) => !isBinding(x)) as SoftwareMapping | undefined;
      return [{ ...base, key: value.key, where: '', mapping, noPath: { missing: ('missing' in place && place.missing) || [] } }];
    })));
  }
  return own;
}

export function valueRows(p: Project, device: string): ValueRow[] {
  const rows = new Map<string, ValueRow>();
  for (const { message, role, signals } of deviceMessages(p, device)) {
    const sends = role === 'P';
    for (const { signal, mapping } of signals) {
      const key = JSON.stringify(sends ? [device, signal.id] : [device, signal.id, subscriptionOf(p, message.id, device) ?? message.id]);
      const known = rows.get(key);
      if (known) {
        known.messages.push(message);
        known.mapping ??= mapping;
        continue;
      }
      rows.set(key, {
        key, device, signal, mapping, messages: [message], role: sends ? 'Sends' : 'Receives',
        ...(sends ? {} : { from: list(publishersOf(p, message)) || 'nobody' }),
      });
    }
  }
  return [...rows.values()];
}

/** "[Mach]", or "[Mach] from ADC-L": which value. */
export const rowText = (row: AnyRow): string => subjectOf(row).name + (row.from === undefined ? '' : ` from ${row.from}`);
/** The same with the path, where the value has several: which row, in the label of a box or a cell. */
export const pathRowText = (row: GridRow): string => rowText(row) + (row.among > 1 ? ` by ${row.where}` : '');

export type { MappingField };

/** The same for the variable of one path. It says its path from then on, also where it said none before. */
function withPathMapping(p: Project, row: ValueRow, path: SignalPath, field: MappingField, value: string): Project {
  const cur = mappingFor(p, path);
  if ((cur?.[field] ?? '') === value) return p;
  const { unassigned: _open, ...had } = cur ?? { variable: '', type: '', requirement: '' };
  const next = { ...had, device: row.device, signalId: path.signalId, [field]: value } as SoftwareMapping;
  withoutEmpty(next);
  if (FIELDS.every((f) => !next[f])) return { ...p, mappings: p.mappings.filter((m) => m !== cur) };
  const { project, port } = portWithId(p, path.device, path.port);
  if (path.subscriptionId === undefined) delete next.subscriptionId; else next.subscriptionId = path.subscriptionId;
  next.frameId = path.frameId;
  if (port === undefined) delete next.port; else next.port = port;
  return { ...project, mappings: cur ? p.mappings.map((m) => (m === cur ? next : m)) : [...p.mappings, next] };
}

/**
 * The project with one field changed of the software mapping of a path, or of a value where the row has none. The same
 * project where nothing changes, and also where a value has several paths and it is not known which one is meant.
 */
export function withMapping(p: Project, row: ValueRow, field: MappingField, value: string): Project {
  if (row.path) return withPathMapping(p, row, row.path, field, value);
  const { device, signal, messages: [message] } = row;
  if (otherSources(p, device, signal.id).length) return withOwnMapping(p, device, signal.id, message.id, { [field]: value });
  const cur = mappingFor(p, device, signal.id, message.id);
  if ((cur?.[field] ?? '') === value) return p;
  const path = cur ? undefined : pathForNew(p, device, signal.id, message.id);
  if (path === 'none') return p;
  const subscriptionId = row.role === 'Receives' && (path || isApart(p, device, message.id, signal.id)) ? subscriptionOf(p, message.id, device) : undefined;
  const next: SoftwareMapping = { device, signalId: signal.id, variable: '', type: '', requirement: '', ...cur, ...path, ...(subscriptionId === undefined ? {} : { subscriptionId }), [field]: value };
  withoutEmpty(next);
  const empty = FIELDS.every((f) => !next[f]);
  const rest = () => p.mappings.filter((m) => m !== cur);
  return { ...p, mappings: empty ? rest() : cur ? p.mappings.map((m) => (m === cur ? next : m)) : [...p.mappings, next] };
}
