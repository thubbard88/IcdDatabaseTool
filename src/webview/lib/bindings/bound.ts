import type { Project, Signal, SignalBinding } from '../../../core/model/types';
import { subscriptionId } from '../instances/form';
import { beyondPath, same } from '../diff';
import { deviceById } from '../lookup';
import { once } from '../once';
import { subscriptionOf } from '../sources';
import { inverse } from '../units';
import { ofSignals } from './data';
import { pathKey, pathsOfValue, placeRecords, type PathAt } from './paths';
import { convert, type Bound, type Kind } from './resolve/convert';
import type { ValueRow } from './rows';

/** A value of the grid as signal bindings hold it, the binding a target has for it, and its conversion worked out. */

export function valueOf(p: Project, row: ValueRow): Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId'> {
  const device = deviceById(p, row.device)?.uid ?? row.device;
  const at = { device, signalId: row.signal.id };
  if (row.role === 'Sends') return at;
  // Where no record of it is held yet, the subscription has the ID it will be stored under.
  return { ...at, subscriptionId: subscriptionOf(p, row.messages[0].id, row.device) ?? subscriptionId(row.messages[0].id, device) };
}

const isValue = (b: SignalBinding) => b.field === undefined || b.field === 'value';
const keyOf = (target: string, b: Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId'>) => JSON.stringify([target, b.device, b.signalId, b.subscriptionId ?? null]);
const indexes = new WeakMap<SignalBinding[], Map<string, SignalBinding[]>>();
/** The bindings that are for signals, as one list for each project, by which `placeRecords` keeps its answer. */
export const signalBindingsOf = once((p: Project): SignalBinding[] => ofSignals(p));

/** The bindings of one target for one path: one, or several after a Git merge. Never those of another path. */
export const bindingsAt = (p: Project, target: string, path: PathAt): SignalBinding[] =>
  (placeRecords(p, signalBindingsOf(p)).on.get(pathKey(path)) ?? []).filter((b) => b.target === target && isValue(b));

/**
 * The bindings of one target for one value: those that say no path, as in data from before, or those of its paths where
 * every path has the same. Where the paths have different ones, or some have none, there is no answer. Nor is there for
 * one that is marked `unassigned`. For a row that has a path it is `bindingsAt` of that path alone.
 */
export function bindingsOf(p: Project, target: string, row: ValueRow): SignalBinding[] {
  if (row.path) return bindingsAt(p, target, row.path);
  const all = p.signalBindings;
  if (!all) return [];
  let index = indexes.get(all);
  if (!index) {
    indexes.set(all, index = new Map());
    for (const b of signalBindingsOf(p)) {
      if (!isValue(b)) continue;
      const key = keyOf(b.target, b);
      const known = index.get(key);
      if (known) known.push(b);
      else index.set(key, [b]);
    }
  }
  const value = valueOf(p, row);
  const own = index.get(keyOf(target, value)) ?? [];
  if (own.every((b) => b.frameId === undefined && !b.unassigned)) return own;
  if (own.some((b) => b.frameId !== undefined)) {
    const each = pathsOfValue(p, value).map((x) => bindingsAt(p, target, x));
    const says = ({ id: _id, ...b }: SignalBinding) => beyondPath(b);
    if (each.some((x) => x.length && x.some((b) => b.frameId !== undefined))) return each.every((x) => x.length && same(says(x[0]), says(each[0][0]))) ? each[0] : [];
  }
  return own.filter((b) => b.frameId === undefined && !b.unassigned);
}

const figure = (n: number) => String(Number(n.toPrecision(6)));

/** "100 m/s is 194.384 kt" for a value that is sent; the other way for one that is received. */
export function worked(signal: Signal, b: Bound, role: ValueRow['role'], kind: Kind = 'binding'): string | undefined {
  const { basis, toIcd: line } = convert(signal, b, kind);
  if (!line || (basis !== 'units' && basis !== 'stated')) return undefined;
  const way = role === 'Sends' ? line : inverse(line);
  if (!way) return undefined;
  const [from, to] = role === 'Sends' ? [b.unit, signal.unit] : [signal.unit, b.unit];
  return [`100`, from, 'is', figure(100 * way.scale + way.offset), to].filter(Boolean).join(' ');
}
