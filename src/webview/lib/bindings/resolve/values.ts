import type { Device, Message, Project, Signal } from '../../../model/types';
import { signalById } from '../../lookup';
import { once } from '../../once';
import { subscriptionOf } from '../../sources';
import { valueRows } from '../rows';
import { compare } from './diagnostics';

/** Step 2: the values of every LRU, from Routing alone. They are the rows of the page. */
export interface Value {
  key: string;
  device: Device;
  lru: string;
  signal: Signal;
  /** Set for a value that is received. */
  subscription?: string;
  /** The messages that carry it, by ID. Several only for a value that is sent. */
  messages: Message[];
}

export const idOf = (d: Device): string => d.uid ?? d.id;
export const keyOf = (lru: string, signal: string, subscription?: string): string => JSON.stringify([lru, signal, subscription ?? '']);

export const valuesOf = once((p: Project): Value[] => p.devices.flatMap((device) => valueRows(p, device.id).flatMap((row): Value[] => {
  if (!signalById(p, row.signal.id)) return [];
  const messages = [...row.messages].sort((a, b) => compare(a.id, b.id));
  const subscription = row.role === 'Receives' ? subscriptionOf(p, messages[0].id, device.id) : undefined;
  const lru = idOf(device);
  return [{ key: keyOf(lru, row.signal.id, subscription), device, lru, signal: row.signal, subscription, messages }];
})));
