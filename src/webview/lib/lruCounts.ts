import type { Device, Message, Project } from '../../core/model/types';
import { deviceConnections } from './deviceConnections';
import { messagesAt } from './lookup';
import { carrierBuses, plural, roleOf } from './routing';

/** What one LRU exchanges, counted for the line under its name. A message counts as received only when it arrives. */
export interface LruCounts { sends: string; receives: string; missed: number }

export function lruCounts(p: Project, device: Device): LruCounts {
  const id = device.id;
  const sent = messagesAt(p, id).filter((m) => roleOf(p, m.id, id) === 'P');
  const buses = new Set(sent.flatMap((m) => carrierBuses(p, m.id, id)));
  const c = deviceConnections(p, device);
  const got = new Set<Message>();
  const from = new Set<string>();
  for (const partner of c.ports.flatMap((x) => x.partners)) {
    if (!partner.from.length) continue;
    from.add(partner.device.id);
    partner.from.forEach((m) => got.add(m));
  }
  return {
    sends: !sent.length ? 'Sends no message' : `Sends ${plural(sent.length, 'message')}${buses.size ? ` on ${plural(buses.size, 'bus', 'buses')}` : ' on no bus'}`,
    receives: got.size ? `receives ${plural(got.size, 'message')} from ${plural(from.size, 'LRU')}` : 'receives no message',
    missed: new Set(c.open.filter((x) => x.to === id).map((x) => x.message)).size,
  };
}
