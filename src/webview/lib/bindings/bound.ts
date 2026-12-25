import type { Project, Signal, SignalBinding } from '../../model/types';
import { subscriptionId } from '../instances/form';
import { deviceById } from '../lookup';
import { subscriptionOf } from '../sources';
import { inverse } from '../units';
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

const keyOf = (target: string, b: Pick<SignalBinding, 'device' | 'signalId' | 'subscriptionId'>) => JSON.stringify([target, b.device, b.signalId, b.subscriptionId ?? null]);
const indexes = new WeakMap<SignalBinding[], Map<string, SignalBinding[]>>();

/** The bindings of one target for one value: one, or several after a Git merge. */
export function bindingsOf(p: Project, target: string, row: ValueRow): SignalBinding[] {
  const all = p.signalBindings;
  if (!all) return [];
  let index = indexes.get(all);
  if (!index) {
    indexes.set(all, index = new Map());
    for (const b of all) {
      if (b.field !== undefined && b.field !== 'value') continue;
      const key = keyOf(b.target, b);
      const known = index.get(key);
      if (known) known.push(b);
      else index.set(key, [b]);
    }
  }
  return index.get(keyOf(target, valueOf(p, row))) ?? [];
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
