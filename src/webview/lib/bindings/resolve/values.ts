import type { Device, Message, Project, Signal } from '../../../model/types';
import { signalById } from '../../lookup';
import { once } from '../../once';
import { valueOf } from '../bound';
import { valueRows, type ValueRow } from '../rows';
import { compare } from './diagnostics';

/**
 * Step 2: the values of every LRU, from Routing alone. They are the rows of the page. It is the one notion of a value:
 * lib/bindings/follow.ts takes it from here too.
 */
export interface Value {
  key: string;
  device: Device;
  lru: string;
  signal: Signal;
  /** Set for a value that is received. */
  subscription?: string;
  /** The messages that carry it, by ID. Several only for a value that is sent. */
  messages: Message[];
  row: ValueRow;
}

export const idOf = (d: Device): string => d.uid ?? d.id;
export const keyOf = (lru: string, signal: string, subscription?: string): string => JSON.stringify([lru, signal, subscription ?? '']);

const known = once((_p: Project) => new Map<Device, Value[]>());
/** The values of one LRU, worked out once for each version of the project. */
export function valuesOfDevice(p: Project, device: Device): Value[] {
  const all = known(p);
  let own = all.get(device);
  if (!own) {
    const lru = idOf(device);
    own = valueRows(p, device.id).map((row): Value => {
      const messages = [...row.messages].sort((a, b) => compare(a.id, b.id));
      const subscription = valueOf(p, row).subscriptionId;
      return { key: keyOf(lru, row.signal.id, subscription), device, lru, signal: row.signal, subscription, messages, row };
    });
    all.set(device, own);
  }
  return own;
}

export const valuesOf = once((p: Project): Value[] => p.devices.flatMap((d) => valuesOfDevice(p, d).filter((v) => signalById(p, v.signal.id))));
