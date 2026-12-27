import { namesFd } from './can';
import { canFd } from './canFd';
import { parseBitRate, textOf } from './read';
import type { BusView } from './types';

/** Whether a line names the rate, the speed or the phase of the data, in this order: "Data bit rate". */
function ofData(line: string): boolean {
  const at = line.search(/\bdata\b/i);
  return at >= 0 && /\b(rate|speed|phase)\b/i.test(line.slice(at + 4));
}

/**
 * CAN FD used to be the word FD in the Variant of a CAN bus. Such a bus becomes a CAN FD bus. Its data bit rate was
 * never asked for: it is taken from the settings if someone wrote it there, and otherwise left as not set, which
 * keeps load and delay unassessed until it is filled in. Anything else on the bus is kept.
 */
export function migrateCanFd<B extends BusView & { kind: string }>(bus: B): B {
  if (bus.protocol !== 'CAN' || !namesFd(textOf(bus, 'Variant'))) return bus;
  const variant = textOf(bus, 'Variant')!;
  const own = bus.settings.find(([l]) => l.split(/[\n\r\u2028\u2029]/).some(ofData));
  // "CAN FD, 2 Mbit/s" can only mean the data. With two such rates there is no telling.
  const faster = (variant.match(/(?<!\d)\d+(?:\.\d+)?\s*[kM](?:bit\/s|bps)/gi) ?? []).filter((t) => parseBitRate(t)! > (bus.bitRate ?? Infinity));
  const rate = own?.[1] ?? (faster.length === 1 ? faster[0] : undefined);
  const data = rate && parseBitRate(rate) !== undefined ? rate : 'Not set';
  const format = /non.?iso|bosch/i.test(variant) ? 'Non-ISO' : 'ISO 11898-1';
  const settings = bus.settings.filter((s) => s !== own).flatMap(([label, value]): [string, string][] => (
    label === 'Variant' ? [['Data bit rate', data], ['Frame format', format]] : [[label, value]]));
  const next = { ...bus, protocol: canFd.name, settings };
  return { ...next, kind: canFd.kind(next) };
}
