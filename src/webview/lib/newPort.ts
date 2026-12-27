import type { Bus, DeviceType, PortType, Project } from '../../core/model/types';
import { deviceById, list } from './routing';
import { busVariant, endpointsOf, rateText, typeOf } from './ports';
import { singleTransmitter } from '../../core/protocols';

/** A port that hardware gets because a connection needs it and none is free. Nobody fills in a form for it: all of it follows from the bus. */

type Direction = NonNullable<PortType['direction']>;
/** "CAN", and "RS422 " with a space, as a number follows. */
const protocolId = (protocol: string) => protocol.replace(/[^A-Za-z0-9]/g, '').replace(/\d$/, '$& ');

/** The next name after one that is there: "A429 RX2" after "A429 RX1". */
function nextPort(taken: string[], like: string): string {
  const [, start, end] = /^(.*?)(\d*)$/s.exec(like)!;
  let n = end ? Number(end) + 1 : 2;
  while (taken.some((x) => x.toLowerCase() === `${start}${n}`.toLowerCase())) n++;
  return `${start}${n}`;
}

/** `ports` are those of the hardware, and `names` what the ports of the LRUs of it are called: each of them can get the new one. */
export function newPort(bus: Bus, direction: Direction, ports: PortType[], names: string[] = []): PortType {
  const one = singleTransmitter(bus.protocol);
  const against = direction === 'Receive' ? 'Transmit' : direction === 'Transmit' ? 'Receive' : undefined;
  const alike = ports.filter((x) => x.protocol === bus.protocol);
  const like = alike.filter((x) => x.direction !== against).at(-1)?.id ?? (one ? `${protocolId(bus.protocol).trim()} ${direction === 'Transmit' ? 'TX' : 'RX'}0` : alike.at(-1)?.id ?? `${protocolId(bus.protocol)}0`);
  const variant = busVariant(bus);
  return { id: nextPort([...ports.map((x) => x.id), ...names], like), protocol: bus.protocol, ...(variant ? { variant } : {}), direction, ...(bus.bitRate ? { rates: [bus.bitRate] } : {}) };
}

/** What an LRU gets for a bus. Undefined where nothing says what its hardware is. */
export function newPortOf(p: Project, device: string, bus: Bus, direction: Direction): { typeId: string; port: PortType } | undefined {
  const d = deviceById(p, device);
  const type = d && typeOf(p, d);
  return type && { typeId: type.id, port: newPort(bus, direction, type.ports, p.devices.filter((x) => x.typeId === type.id).flatMap((x) => endpointsOf(p, x).map((e) => e.name))) };
}

/** "CAN, Receive, 500 kbit/s" */
export const portFacts = (x: PortType) => [x.protocol, x.direction, ...(x.rates ?? []).map(rateText)].filter(Boolean).join(', ');
/** Whose hardware it is besides `device`: they get the port too. */
export function alsoOnIt(p: Project, typeId: string, device?: string): string {
  const others = p.devices.filter((d) => d.typeId === typeId && d.id !== device).map((d) => d.id);
  return others.length ? `${list(others)} ${others.length === 1 ? 'is' : 'are'} the same hardware and ${others.length === 1 ? 'gets' : 'get'} it too.` : '';
}
/** "a CAN port", "an ARINC 429 port", "an RS-422 port" */
export const aPort = (protocol: string) => `${/^([aeiou]|RS)/i.test(protocol) ? 'an' : 'a'} ${protocol} port`;
export const withPort = (type: DeviceType, port: PortType): DeviceType => ({ ...type, ports: [...type.ports, port] });
