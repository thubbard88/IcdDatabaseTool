import { defaultsOf, kindText, valueOf } from '../../src/core/protocols';
import { isNotSet } from '../../src/core/protocols/custom';
import type { Bus, DeviceType, PortType } from '../../src/core/model/types';
import type { Ids } from './ids';
import { oneWay, protocolOf } from './names';
import type { Plan } from './plan';

/** Buses with what the program offers for a new one, and the LRU types with their ports. */

export function busRecord(name: string, ids: Ids): Bus {
  const protocol = protocolOf(name);
  const d = valueOf(defaultsOf(protocol));
  // Analog links are not made on the Buses screen, so the program offers nothing for a new one.
  if (!d) return { name, id: ids.record('bus'), code: name, protocol, kind: 'Analog, voltage', settings: [], color: '#c9b79c', fill: '#1f2126', diagram: { kind: 'bar', x: 0, y: 0, w: 320 } };
  const set: Record<string, string> = {};
  if (name.startsWith('A429L-')) set.Speed = 'Low, 12.5 kbit/s';
  const settings = d.settings.map((s): [string, string] => [s.label, set[s.label] ?? (isNotSet(s.initial) ? 'Not set' : s.initial)]);
  const bitRate = name.startsWith('A429L-') ? 12_500 : d.bitRate;
  const bus: Bus = {
    name, id: ids.record('bus'), code: name, protocol, kind: protocol, ...(bitRate ? { bitRate } : {}), ...(d.loadLimitPct ? { loadLimitPct: d.loadLimitPct } : {}),
    settings, color: d.color, fill: d.fill, diagram: { kind: 'bar', x: 0, y: 0, w: 320 },
  };
  return { ...bus, kind: kindText(bus) };
}

const RATES: Record<string, number> = { CAN: 500_000, 'CAN FD': 500_000, Ethernet: 100_000_000, 'RS-422': 115_200, FlexRay: 10_000_000 };
const VARIANT: Record<string, string> = { CAN: 'Classic CAN 2.0', 'CAN FD': 'CAN FD, ISO 11898-1' };

export function typeRecords(plan: Plan, ids: Ids): DeviceType[] {
  // ARINC 429 ports of a type that hears or talks low speed take both speeds.
  return [...plan.types].map(([name, ports]) => ({
    id: ids.of('ICD-LRU-'), name, manufacturer: 'Example Avionics', revision: 'A',
    ports: ports.map((x): PortType => ({
      id: x.id, protocol: x.protocol, direction: !oneWay(x.protocol) ? 'Bidirectional' : x.sends ? 'Transmit' : 'Receive',
      ...(x.protocol === 'ARINC 429' ? { rates: [100_000, 12_500] } : RATES[x.protocol] ? { rates: [RATES[x.protocol]] } : {}),
      ...(VARIANT[x.protocol] ? { variant: VARIANT[x.protocol] } : {}),
    })),
  }));
}
