import type { Bus, Design, Device, Message, Project, Realization, Signal } from '../../core/model/types';
import { connectionsOf, isSent, pathsNamed, pathsTo, portNamed, receiversOf, sentBy, wrongPort } from './connections';
import { wrongPortText } from './instances/inputPorts';
import { busByName, deviceById, devicesWith, messageById, realizationsOf, roleOf, signalById } from './lookup';
import { screenOf } from '../../core/protocols';
import { endpointsOf, listenersOn, sendersOn, wiringFaults } from './ports';

/** Lookups and publish/subscribe logic shared by most screens. */

export { busByName, deviceById, messageById, realizationsOf, roleOf, signalById };

/** Messages that still hold a signal another one has replaced. */
export const retiredInUse = (d: Pick<Design, 'messages' | 'signals'>): { message: Message; signal: Signal }[] => {
  const retired = new Map(d.signals.filter((s) => s.retiredBy).map((s) => [s.id, s]));
  return d.messages.flatMap((message) => message.signalIds.flatMap((id) => { const signal = retired.get(id); return signal ? [{ message, signal }] : []; }));
};

/** The screen a bus or link is described on. Buses shows only those that carry frames. */
export const busScreen = (p: Project, name: string) => screenOf(busByName(p, name)?.protocol ?? '');

export const isAttached = (d: Device, bus: string) => bus !== '' && d.ports.some((port) => port.bus === bus);
export const devicesOn = (p: Project, bus: string) => p.devices.filter((d) => isAttached(d, bus));

export const realizationsOn = (p: Project, bus: string): Realization[] =>
  p.realizations.filter((r) => r.bus === bus && !r.example);

/** Wired through a port that may send there. A port with no direction and no role works both ways. */
export const canTransmit = (p: Project, d: Device, bus: string) => sendersOn(p, d, bus).length > 0;
export const canReceive = (p: Project, d: Device, bus: string) => listenersOn(p, d, bus).length > 0;

/** Each bus once: a message can be on one bus twice. */
export const busesOf = (on: { bus: string }[]): string[] => [...new Set(on.map((x) => x.bus))];

/** Buses the message is realized on where one of its publishers can transmit. */
export const sendingBuses = (p: Project, messageId: string): string[] => busesOf(connectionsOf(p, messageId).sent.filter((x) => x.senders.length));

/**
 * Buses that carry a message to or from a device. For a subscriber, the
 * publisher must be able to send there and the subscriber to receive there,
 * through ports that fit each other: a bus that only one of them is on
 * delivers nothing.
 */
export function carrierBuses(p: Project, messageId: string, device: string): string[] {
  const role = roleOf(p, messageId, device);
  if (role === 'P') return busesOf(sentBy(p, messageId, device));
  if (role === 'S') return busesOf(pathsTo(p, messageId, device));
  // No role, so no connection: only where its wiring meets the message.
  const d = deviceById(p, device);
  return d ? busesOf(realizationsOf(p, messageId)).filter((bus) => isAttached(d, bus)) : [];
}

export const publishersOf = (p: Project, m: Message) => devicesWith(p, m.id, 'P').map((d) => d.id);
/**
 * Rule for every place that needs a publisher: text that only says who publishes names all of them, and anything that has
 * to pick one asks for exactly one first. Nothing takes the first of several.
 */
export const severalPublishers = (p: Project, m: Message): string | undefined => {
  const pubs = publishersOf(p, m);
  return pubs.length > 1 ? `${m.name} has ${pubs.length} publishers, ${list(pubs)}. Keep exactly one in Routing first.` : undefined;
};
/** Everyone who publishes one of these messages, once each. For a signal, that is every message that carries it. */
export const sourcesOf = (p: Project, messages: Message[]): string[] => [...new Set(messages.flatMap((m) => publishersOf(p, m)))];
export const subscribersOf = (p: Project, m: Message) => devicesWith(p, m.id, 'S').map((d) => d.id);

/** Subscribers that receive the message over this particular bus. Who has a realization at hand asks receiversOf(). */
export const receiversOn = (p: Project, m: Message, bus: string) =>
  connectionsOf(p, m.id).routes.filter((x) => x.paths.some((path) => path.bus === bus)).map((x) => x.receiver);

/** Why ports of a device that are wired to a bus cannot work there. */
export const faultsOn = (p: Project, d: Device, bus: string): string[] =>
  endpointsOf(p, d).filter((e) => e.bus === bus).flatMap((e) => (e.missing ? [`Its LRU type has no port ${e.portId}, which ${d.id} ${e.name} refers to.`] : wiringFaults(p, e, bus)));

export interface RoutingIssue {
  /** Stable name of the rule and, with the message and `about`, of this issue. */
  kind: 'no-publisher' | 'publishers' | 'no-subscriber' | 'publisher-off-bus' | 'undelivered' | 'no-sender' | 'no-reach';
  /** Device or realization ID it is about; '' for the message as a whole. */
  about: string;
  messageId: string;
  name: string;
  /** Short form, for the routing matrix. */
  text: string;
  /** Long form, for the project checks list. */
  detail: string;
  level: 'Error' | 'Warning';
  devices: string[];
  /** The words it had when it could first be accepted. A warning accepted by them stays accepted when `detail` is worded better. */
  evidence?: string;
  /** It says what to wire already, so nothing is worked out for it from the hardware. */
  settled?: true;
}

/** Of all messages, or of those that are asked about. */
export function routingIssues(p: Project, messages: readonly Message[] = p.messages): RoutingIssue[] {
  const out: RoutingIssue[] = [];
  for (const m of messages) {
    const pubs = publishersOf(p, m);
    const { routes } = connectionsOf(p, m.id);
    const subs = routes.map((x) => x.receiver);
    const add = (kind: RoutingIssue['kind'], about: string, level: RoutingIssue['level'], text: string, detail: string, devices: string[], evidence?: string) =>
      out.push({ kind, about, messageId: m.id, name: m.name, text, detail, level, devices, ...(evidence === undefined ? {} : { evidence }) });
    if (pubs.length === 0) add('no-publisher', '', 'Error', 'No publisher.', 'No LRU publishes this message.', subs);
    if (pubs.length > 1) add('publishers', '', 'Error', `${pubs.length} publishers. A logical message needs exactly one.`, `${pubs.length} LRUs publish this message. It needs exactly one.`, pubs);
    if (pubs.length > 0 && subs.length === 0) {
      const buses = busesOf(realizationsOf(p, m.id));
      const published = `Published${buses.length ? ' on ' + buses.join(' and ') : ''}`;
      add('no-subscriber', '', 'Warning', 'Published but no LRU is a receiver of it.', `${published} but no LRU is a receiver of it.`, pubs, `${published} but no device subscribes.`);
    }
    const real = realizationsOf(p, m.id);
    const on = busesOf(real);
    const sending = sendingBuses(p, m.id);
    const near = (d: string) => on.filter((bus) => isAttached(deviceById(p, d)!, bus));
    for (const d of pubs) {
      if (sentBy(p, m.id, d).length) continue;
      const faults = near(d).flatMap((bus) => faultsOn(p, deviceById(p, d)!, bus));
      if (faults.length) {
        add('publisher-off-bus', d, 'Error', `${d} cannot send it. ${faults[0]}`, `${d} publishes but cannot send it. ${faults.join(' ')}`, [d]);
        continue;
      }
      if (real.some((r) => portNamed(p, r) && canTransmit(p, deviceById(p, d)!, r.bus))) add('publisher-off-bus', d, 'Error', `${d} cannot send it by the port chosen for it.`, `${d} publishes but cannot send it by the port chosen for it.`, [d]);
      else if (near(d).length) add('publisher-off-bus', d, 'Error', `${d} can only receive on ${list(near(d))}.`, `${d} publishes but its port on ${list(near(d))} can only receive.`, [d]);
      else add('publisher-off-bus', d, 'Error', `${d} is on no bus that carries this message.`, `${d} publishes but is on no bus that carries this message.`, [d]);
    }
    for (const { receiver: d, paths } of routes) {
      if (paths.length) continue;
      const others = pubs.filter((x) => x !== d);
      const receiving = near(d).filter((bus) => canReceive(p, deviceById(p, d)!, bus));
      const wrong = wrongPort(p, m.id, d);
      if (wrong) {
        const text = wrongPortText({ ...wrong, reader: d, source: 'it' });
        out.push({ kind: 'undelivered', about: d, messageId: m.id, name: m.name, level: 'Error', text: `${d} does not take it at ${wrong.at.map((x) => x.name).join(' or ')}.`, detail: text, devices: [d, ...others], settled: true });
        continue;
      }
      if (!near(d).length) add('undelivered', d, 'Error', `${d} is on no bus that carries this message.`, `${d} is a receiver of it, but is on no bus that carries this message.`, [d, ...others]);
      else if (!receiving.length) add('undelivered', d, 'Error', `${d} can only transmit on ${list(near(d))}.`, `${d} is a receiver of it, but its port on ${list(near(d))} can only transmit.`, [d, ...others]);
      else if (pubs.length && pathsNamed(p, m.id, deviceById(p, d)!)) add('undelivered', d, 'Error', `No path chosen for ${d} works.`, `${d} is a receiver of it, but none of the paths chosen for it delivers this message.`, [d, ...others]);
      else if (pubs.length) {
        add('undelivered', d, 'Error', `${d} is not reached by ${list(pubs)}.`,
          `${d} can receive on ${list(receiving)}, but ${list(pubs)} ${sending.length ? `sends it only on ${list(sending)}` : 'cannot send it on any bus'}. No bus joins them.`, [d, ...others]);
      }
    }
    // A realization that delivers nothing, although the message may arrive another way.
    if (pubs.length) {
      for (const r of real) {
        if (!busByName(p, r.bus)) continue;
        if (!isSent(p, r)) add('no-sender', r.id, 'Warning', `It has no sender on ${r.bus}.`, `${r.id} puts it on ${r.bus}, where ${list(pubs)} cannot transmit.`, pubs);
        else if (subs.length && !receiversOf(p, r).length) add('no-reach', r.id, 'Warning', `It reaches no receiver on ${r.bus}.`, `${r.id} puts it on ${r.bus}, where none of its receivers can receive it.`, pubs, `${r.id} puts it on ${r.bus}, where no subscriber can receive it.`);
      }
    }
  }
  return out;
}

/** Messages a device publishes or receives on one bus. */
export function trafficOn(p: Project, device: string, bus: Bus | string) {
  const name = typeof bus === 'string' ? bus : bus.name;
  const here = p.messages.filter((m) => carrierBuses(p, m.id, device).includes(name));
  return {
    published: here.filter((m) => roleOf(p, m.id, device) === 'P'),
    subscribed: here.filter((m) => roleOf(p, m.id, device) === 'S'),
  };
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** "A, B and C" */
export function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}
