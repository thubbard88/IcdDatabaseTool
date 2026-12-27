import type { Bus, Device, DeviceType, PortType, Project, Protocol } from '../../core/model/types';
import { busByName, deviceById, roleOf } from './lookup';
import { carriesFrames, portFits, singleTransmitter } from '../../core/protocols';
import { rateText } from '../../core/protocols/read';

export { rateText };

/**
 * The one rule for whether ports can pass a message over a bus. The list of
 * connections (connections.ts), and through it every screen that says who
 * receives what, is built on it.
 *
 * A capability nobody has defined never rules anything out; it is listed by
 * `gaps` so that a result resting on it can say so.
 */

/** One physical port of one installation: device ID plus port ID. */
export interface Endpoint {
  device: string;
  /** Name on the installation, or the type's port ID while the installation has no entry for it. */
  name: string;
  /** Bus it is wired to; '' while it is not wired. */
  bus: string;
  /** Position in Device.ports. Absent for a port that only the type lists. */
  index?: number;
  portId?: string;
  type?: PortType;
  role?: 'Transmitter' | 'Receiver';
  /** It refers to a port its LRU type does not have. It delivers nothing until that is repaired. */
  missing?: boolean;
}

export const portLabel = (e: Endpoint) => `${e.device} ${e.name}`;
export const typeOf = (p: Project, d: Device): DeviceType | undefined => (p.deviceTypes ?? []).find((t) => t.id === d.typeId);

/** Every port of an installation: those it has an entry for, then those only its type lists. */
export function endpointsOf(p: Project, d: Device): Endpoint[] {
  const type = typeOf(p, d);
  const out = d.ports.map((port, index): Endpoint => {
    const def = type?.ports.find((x) => x.id === port.portId);
    return {
      device: d.id, name: port.name, bus: port.bus, index,
      ...(port.portId !== undefined ? { portId: port.portId } : {}),
      ...(port.role ? { role: port.role } : {}),
      ...(def ? { type: def } : {}),
      ...(port.portId !== undefined && d.typeId !== undefined && !def ? { missing: true } : {}),
    };
  });
  for (const def of type?.ports ?? []) {
    if (!d.ports.some((x) => x.portId === def.id)) out.push({ device: d.id, name: def.id, bus: '', portId: def.id, type: def });
  }
  return out;
}

/** What the hardware does decides; a role set on the wiring only narrows a port that could do both. */
export function directionOf(e: Endpoint): PortType['direction'] {
  if (e.type?.direction && e.type.direction !== 'Bidirectional') return e.type.direction;
  return e.role === 'Transmitter' ? 'Transmit' : e.role === 'Receiver' ? 'Receive' : e.type?.direction;
}
export const sends = (e: Endpoint) => directionOf(e) !== 'Receive';
export const receives = (e: Endpoint) => directionOf(e) !== 'Transmit';

export const protocolOf = (p: Project, e: Endpoint): Protocol | undefined => e.type?.protocol ?? busByName(p, e.bus)?.protocol;

/** Variants a text names, separated by commas. The CAN names for classic frames all mean the same thing on the wire. */
function variants(text: string): string[] {
  return text.split(/[,;]/).map((x) => x.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean)
    .map((x) => (/\bfd\b/.test(x) ? 'can fd' : /2\.0|classic/.test(x) ? 'can 2.0' : x));
}
export function variantsDiffer(a: string | undefined, b: string | undefined): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  const other = variants(b);
  return !variants(a).some((x) => other.includes(x));
}
export const busVariant = (bus: Bus | undefined) => bus?.settings.find(([label]) => label === 'Variant')?.[1];
/** What the variant of a port is held against: the port at the other end, or else the bus. A CAN port on a CAN FD bus has to be one that can send CAN FD. */
export const variantAsked = (e: Endpoint, other: Endpoint, bus: Bus | undefined) =>
  other.type?.variant ?? busVariant(bus) ?? (bus && e.type && e.type.protocol !== bus.protocol ? bus.protocol : undefined);
/** Variants are compared within one protocol. Between two, `portFits` has the say. */
export const portsDiffer = (a: Endpoint, b: Endpoint) => a.type?.protocol === b.type?.protocol && variantsDiffer(a.type?.variant, b.type?.variant);

type Fitting = { protocol: string; variant?: string };
/** Protocols of a bus that both ports could be wired to. */
export const sharedProtocols = (a: Fitting, b: Fitting): string[] => [...new Set([a.protocol, b.protocol])].filter((x) => portFits(x, a) && portFits(x, b));

const rates = (e: Endpoint) => (e.type?.rates?.length ? e.type.rates : undefined);
/** Bit rates both ports support, or undefined when either has none defined. */
export function commonRates(a: Endpoint, b: Endpoint): number[] | undefined {
  const [x, y] = [rates(a), rates(b)];
  return x && y ? x.filter((r) => y.includes(r)) : undefined;
}

/** Messages a device sends or receives through a port, were it on this bus. `extra` is one about to be added. */
function handled(p: Project, e: Endpoint, bus: string, extra?: string): number {
  const ids = new Set(extra ? [extra] : []);
  for (const r of p.realizations) {
    if (r.bus !== bus || r.example) continue;
    const role = roleOf(p, r.messageId, e.device);
    if ((role === 'P' && sends(e)) || (role === 'S' && receives(e))) ids.add(r.messageId);
  }
  return ids.size;
}

/** Ports wired to a bus that takes one transmitter and that transmit, whatever tells so: their type or their role. */
export const transmittersOn = (p: Project, bus: Bus): Endpoint[] =>
  singleTransmitter(bus.protocol) ? p.devices.filter((d) => d.ports.some((x) => x.bus === bus.name)).flatMap((d) => endpointsOf(p, d)).filter((x) => x.bus === bus.name && directionOf(x) === 'Transmit') : [];

export const transmitterFault = (bus: Bus, other: Endpoint) =>
  `${bus.name} already has a transmitter, ${portLabel(other)}. ${/^[aeiou]/i.test(bus.protocol) ? 'An' : 'A'} ${bus.protocol} bus takes one.`;

/**
 * Why a port cannot be on a bus. The single transmitter rule needs only the
 * direction, which a role can give; the rest is judged on what its type defines.
 * `single` is false to leave that rule out, where it is reported once for the bus.
 * Used both for wiring that exists and for wiring about to be made.
 */
export function wiringFaults(p: Project, e: Endpoint, busName: string, messageId?: string, single = true): string[] {
  const { type } = e;
  const d = deviceById(p, e.device);
  if (!d || !busName) return [];
  const bus = busByName(p, busName);
  const out: string[] = [];
  if (single && bus && directionOf(e) === 'Transmit') {
    const other = transmittersOn(p, bus).find((x) => !(x.device === e.device && (e.index !== undefined ? x.index === e.index : e.portId !== undefined && x.portId === e.portId)));
    if (other) out.push(transmitterFault(bus, other));
  }
  if (!type) return out;
  if (bus) {
    if (!portFits(bus.protocol, type)) return [`${portLabel(e)} is ${type.protocol}, but ${bus.name} is ${bus.protocol}.`];
    if (bus.protocol === type.protocol && variantsDiffer(type.variant, busVariant(bus))) out.push(`${portLabel(e)} is ${type.variant}, but ${bus.name} is ${busVariant(bus)}.`);
    if (bus.bitRate && type.rates?.length && !type.rates.includes(bus.bitRate)) {
      out.push(`${bus.name} runs at ${rateText(bus.bitRate)}, but ${portLabel(e)} supports only ${type.rates.map(rateText).join(', ')}.`);
    }
  }
  const wired = d.ports.filter((x, i) => x.bus && i !== e.index);
  const twice = wired.find((x) => x.portId === type.id && x.bus !== busName);
  if (twice) out.push(`${e.device} ${type.id} is already wired to ${twice.bus}. A port can be wired to one bus only.`);
  if (type.resource) {
    const shared = wired.find((x) => x.portId !== type.id && typeOf(p, d)?.ports.some((t) => t.id === x.portId && t.resource === type.resource));
    if (shared) out.push(`${portLabel(e)} shares ${type.resource} with ${shared.name}, which is wired to ${shared.bus}. Only one of them can be used.`);
  }
  if (type.capacity !== undefined) {
    const n = handled(p, e, busName, messageId);
    if (n > type.capacity) out.push(`${portLabel(e)} can handle ${type.capacity} ${type.capacity === 1 ? 'message' : 'messages'} and would have ${n} on ${busName}.`);
  }
  return out;
}

const usable = (p: Project, e: Endpoint, messageId?: string) => !e.missing && !wiringFaults(p, e, e.bus, messageId).length;
const on = (p: Project, d: Device, bus: string) => (bus ? endpointsOf(p, d).filter((e) => e.bus === bus) : []);

/** Ports through which a device can send, or receive, on a bus it is wired to. */
export const sendersOn = (p: Project, d: Device, bus: string) => on(p, d, bus).filter((e) => sends(e) && usable(p, e));
export const listenersOn = (p: Project, d: Device, bus: string) => on(p, d, bus).filter((e) => receives(e) && usable(p, e));

/** The pairs of these ports that can pass a message to each other. */
export const fitting = (senders: Endpoint[], listeners: Endpoint[]): { from: Endpoint; to: Endpoint }[] =>
  senders.flatMap((a) => listeners.filter((b) => !portsDiffer(a, b)).map((b) => ({ from: a, to: b })));

/**
 * Port pairs that carry a message from one device to another over a bus, if it
 * is realized there. Give the message when it is not realized yet, so that it
 * counts towards what the ports can handle.
 */
export function joins(p: Project, from: Device, to: Device, bus: string, messageId?: string): { from: Endpoint; to: Endpoint }[] {
  const fit = (e: Endpoint) => !messageId || usable(p, e, messageId);
  const listeners = listenersOn(p, to, bus).filter(fit);
  if (!listeners.length) return [];
  return fitting(sendersOn(p, from, bus).filter(fit), listeners);
}

/** Capabilities of a port that nobody has defined. `otherVariant` is what it has to match, if that states a variant. */
export function gaps(e: Endpoint, otherVariant?: string): string[] {
  if (e.missing) return ['a definition in its LRU type'];
  if (!e.type) return ['capabilities'];
  const out: string[] = [];
  if (!e.type.direction) out.push('direction');
  if (carriesFrames(e.type) && !e.type.rates?.length) out.push('supported rates');
  if (!e.type.variant?.trim() && otherVariant?.trim()) out.push('protocol variant');
  return out;
}

/** Buses that take one transmitter and have more, each with the ports that transmit on it. */
export const transmitterConflicts = (p: Project): { bus: Bus; ports: Endpoint[] }[] =>
  p.buses.map((bus) => ({ bus, ports: transmittersOn(p, bus) })).filter((x) => x.ports.length > 1);
