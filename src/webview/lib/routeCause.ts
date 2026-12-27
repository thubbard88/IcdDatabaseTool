import { keptDesign } from '../../storage/records';
import type { DeviceType, Project } from '../../core/model/types';
import { attachDevice, portNames } from './busEdit';
import { pathsTo, reachAt, type Reach } from './connections';
import { wireProblem } from './guided/hardware';
import { permits, wrongPortText } from './instances/inputPorts';
import type { InterfaceInput } from './instances/types';
import { once } from './once';
import { singleTransmitter } from '../../core/protocols';
import { endpointsOf, typeOf } from './ports';
import { busByName, busScreen, busesOf, deviceById, isAttached, list, messageById, realizationsOf, routingIssues, sendingBuses } from './routing';
import { messageText } from './sources';

/** Why a receiver does not get a message, in the words of the finding on Checks, and what would bring it there. */
export interface RouteCause {
  /** The first sentences name the buses and the port that is not there. */
  text: string;
  /** A new port with this name, on this bus, brings the message. */
  attach: { bus: string; port: string }[];
  /** Its LRU type has no free port for these buses that the message would arrive at. */
  full?: { type: DeviceType; buses: string[] };
}

/** Undefined where Checks finds nothing wrong at this receiver. */
export function causeOf(p: Project, messageId: string, receiver: string): RouteCause | undefined {
  const [m, d] = [messageById(p, messageId), deviceById(p, receiver)];
  if (!m || !d) return undefined;
  const issues = routingIssues(p, [m]);
  const own = issues.find((x) => x.kind === 'undelivered' && x.about === receiver);
  if (!own) return undefined;
  // It arrives, only at the wrong port.
  if (own.settled) return { text: own.detail, attach: [] };
  const [on, sending] = [busesOf(realizationsOf(p, m.id)), sendingBuses(p, m.id)];
  const unsent = issues.filter((x) => x.kind === 'no-publisher' || x.kind === 'publisher-off-bus').map((x) => x.detail);
  if (!on.length) return { text: [...unsent.slice(0, 1), `${messageText(p, m)} is not on a bus yet.`].join(' '), attach: [] };
  if (!sending.length) return { text: [...unsent, own.detail].join(' '), attach: [] };
  const off = sending.filter((bus) => !isAttached(d, bus));
  const text = on.some((bus) => isAttached(d, bus)) ? own.detail : `${messageText(p, m)} is sent on ${list(sending)}. ${receiver} has no port on ${sending.length > 1 ? 'any of them' : sending[0]}.`;
  const here = off.filter((bus) => busScreen(p, bus) === 'buses');
  // Tried out, so that nothing is offered that leaves the error as it is.
  const attach = here.flatMap((bus) => {
    const role = singleTransmitter(busByName(p, bus)!.protocol) ? 'Receiver' as const : undefined;
    const port = portNames(p, receiver, bus).find((name) => pathsTo(attachDevice(p, bus, receiver, name, role), messageId, receiver).length);
    return port ? [{ bus, port }] : [];
  });
  const type = typeOf(p, d);
  const left = here.filter((bus) => !attach.some((x) => x.bus === bus));
  return { text, attach, ...(type && left.length ? { full: { type, buses: left } } : {}) };
}

/** A source for an input, or a reader for a message, before it is chosen. */
export interface Arrival extends Reach {
  /** In a list, after a name: "port CAN2 of FCC-1 is not wired". Absent where it can be delivered. */
  why?: string;
  /** What Checks would say of it, where it has more to say. */
  detail?: string;
}
/**
 * Whether a message would arrive at an input of a receiver, by the same rule as the delivery itself. `called` is what
 * the receiver is called on screen, or '' in a list of receivers, where its name stands before the reason.
 */
export function arrivalAt(p: Project, messageId: string, receiver: string, input: InterfaceInput | undefined, called = receiver): Arrival {
  const reach = reachAt(p, messageId, receiver, input);
  const { on, by, wrong } = reach;
  if (by.length) return reach;
  if (!on.length) return { ...reach, why: 'not sent on any bus' };
  const either = (xs: string[]) => [...new Set(xs)].join(' or ');
  const port = (names: string[]) => (called ? `port ${either(names)} of ${called}` : `its port ${either(names)}`);
  if (wrong) {
    const detail = wrongPortText({ ...wrong, reader: called || receiver, source: 'it' });
    const free = wrong.takes.filter((x) => !x.bus);
    // Which port brings it is said first: from the bus alone nobody sees that it is another one.
    const says = (why: string) => `would arrive at port ${either(wrong.at.map((x) => x.name))}, and ${why}`;
    if (!wrong.takes.length) return { ...reach, detail, why: says(`${called || 'it'} has no port ${either(wrong.named)}`) };
    if (free.length) return { ...reach, detail, why: says(`${port(free.map((x) => x.name))} is not wired`) };
    if (wrong.takes.some((x) => on.includes(x.bus))) return { ...reach, detail, why: says(`${port(wrong.takes.map((x) => x.name))} cannot receive it`) };
    return { ...reach, detail, why: says(`${port(wrong.takes.map((x) => x.name))} is wired to ${either(wrong.takes.map((x) => x.bus))}`) };
  }
  const d = deviceById(p, receiver);
  const here = on.filter((bus) => d && isAttached(d, bus));
  if (here.length) return { ...reach, why: `no port ${called ? `of ${called} ` : ''}on ${list(here)} can receive it` };
  return { ...reach, why: called ? `not on a bus of ${called}` : `not on ${either(on)}` };
}
/** A source in a list: which bus it is on, and what becomes of it. */
export const sourceText = (label: string, x: Arrival): string => `${label}${x.on.length ? `, on ${list(x.on)}` : ''}: ${x.why ?? 'can be delivered'}`;

/** A free port of an LRU that is there, and a bus. Both by permanent ID, and by name for the screen. */
export interface WireOffer { device: string; port: string; bus: string; text: string }
/** Free ports of a receiver that bring it the message once they are wired. Each is tried out. */
export function wiresFor(p: Project, messageId: string, receiver: string, input: InterfaceInput | undefined): WireOffer[] {
  const d = deviceById(p, receiver);
  const kept = d && keptDesign(p).devices.find((x) => x.id === (d.uid ?? d.id));
  const { on, by } = reachAt(p, messageId, receiver, input);
  if (!d || !kept || by.length) return [];
  return endpointsOf(p, d).filter((e) => !e.bus && !e.missing && permits(input, e)).flatMap((e) => on.flatMap((name): WireOffer[] => {
    const own = e.index === undefined ? undefined : d.ports[e.index];
    const port = kept.ports.find((x) => (own?.id !== undefined ? x.id === own.id : x.portId === e.portId));
    const bus = busByName(p, name);
    if (!port || !bus || wireProblem(p, e, name)) return [];
    const ports = own ? d.ports.map((x) => (x === own ? { ...x, bus: name } : x)) : [...d.ports, { name: e.name, portId: e.portId, bus: name }];
    const tried: Project = { ...p, devices: p.devices.map((x) => (x === d ? { ...d, ports } : x)) };
    return reachAt(tried, messageId, receiver, input).by.length ? [{ device: kept.id, port: port.id, bus: bus.id, text: `Wire ${e.name} of ${receiver} to ${name} as well` }] : [];
  }));
}

const tries = once((_p: Project) => new Map<string, Project>());
/** A project with a draft in it, to ask what its wiring does. The last few are kept: a step asks for the same one many times. */
export function triedOut(p: Project, key: string, make: () => Project): Project {
  const known = tries(p);
  let made = known.get(key);
  if (!made) {
    if (known.size >= 4) known.delete(known.keys().next().value!);
    known.set(key, (made = make()));
  }
  return made;
}
