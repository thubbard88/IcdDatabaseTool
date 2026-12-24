import type { Bus, Device, Message, Project, Realization, Role } from '../model/types';

/** Lookups and publish/subscribe logic shared by most screens. */

export const signalById = (p: Project, id: string) => p.signals.find((s) => s.id === id);
export const messageById = (p: Project, id: string) => p.messages.find((m) => m.id === id);
export const busByName = (p: Project, name: string) => p.buses.find((b) => b.name === name);
export const deviceById = (p: Project, id: string) => p.devices.find((d) => d.id === id);

export const roleOf = (p: Project, messageId: string, device: string): Role => p.roles[messageId]?.[device] ?? '';

export const isAttached = (d: Device, bus: string) => d.ports.some((port) => port.bus === bus);
export const devicesOn = (p: Project, bus: string) => p.devices.filter((d) => isAttached(d, bus));

/** Realizations that count: examples are left out of routing, loading and timing. */
export const realizationsOf = (p: Project, messageId: string, withExamples = false): Realization[] =>
  p.realizations.filter((r) => r.messageId === messageId && (withExamples || !r.example));

export const realizationsOn = (p: Project, bus: string): Realization[] =>
  p.realizations.filter((r) => r.bus === bus && !r.example);

/** Attached through a port that may send. A port with no role works both ways. */
export const canTransmit = (d: Device, bus: string) => d.ports.some((port) => port.bus === bus && port.role !== 'Receiver');
export const canReceive = (d: Device, bus: string) => d.ports.some((port) => port.bus === bus && port.role !== 'Transmitter');

/** Buses the message is realized on where one of its publishers can transmit. */
export function sendingBuses(p: Project, messageId: string): string[] {
  const pubs = p.devices.filter((d) => roleOf(p, messageId, d.id) === 'P');
  return [...new Set(realizationsOf(p, messageId).map((r) => r.bus))].filter((bus) => pubs.some((d) => canTransmit(d, bus)));
}

/**
 * Buses that carry a message to or from a device. For a subscriber, the
 * publisher must be able to send there and the subscriber to receive there: a
 * bus that only one of them is on delivers nothing.
 */
export function carrierBuses(p: Project, messageId: string, device: string): string[] {
  const d = deviceById(p, device);
  if (!d) return [];
  const role = roleOf(p, messageId, device);
  if (role === 'S') return sendingBuses(p, messageId).filter((bus) => canReceive(d, bus));
  const usable = role === 'P' ? canTransmit : isAttached;
  return [...new Set(realizationsOf(p, messageId).map((r) => r.bus).filter((bus) => usable(d, bus)))];
}

export const publishersOf = (p: Project, m: Message) => p.devices.filter((d) => roleOf(p, m.id, d.id) === 'P').map((d) => d.id);
export const subscribersOf = (p: Project, m: Message) => p.devices.filter((d) => roleOf(p, m.id, d.id) === 'S').map((d) => d.id);

/** Subscribers that receive the message over this particular bus. */
export const receiversOn = (p: Project, m: Message, bus: string) =>
  subscribersOf(p, m).filter((d) => carrierBuses(p, m.id, d).includes(bus));

export const nextRole = (r: Role): Role => (r === '' ? 'P' : r === 'P' ? 'S' : '');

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
}

export function routingIssues(p: Project): RoutingIssue[] {
  const out: RoutingIssue[] = [];
  for (const m of p.messages) {
    const pubs = publishersOf(p, m);
    const subs = subscribersOf(p, m);
    const add = (kind: RoutingIssue['kind'], about: string, level: RoutingIssue['level'], text: string, detail: string, devices: string[]) =>
      out.push({ kind, about, messageId: m.id, name: m.name, text, detail, level, devices });
    if (pubs.length === 0) add('no-publisher', '', 'Error', 'No publisher.', 'No device publishes this message.', subs);
    if (pubs.length > 1) add('publishers', '', 'Error', `${pubs.length} publishers. A logical message needs exactly one.`, `${pubs.length} devices publish this message. It needs exactly one.`, pubs);
    if (pubs.length > 0 && subs.length === 0) {
      const buses = [...new Set(realizationsOf(p, m.id).map((r) => r.bus))];
      add('no-subscriber', '', 'Warning', 'Published but no device subscribes.', `Published${buses.length ? ' on ' + buses.join(' and ') : ''} but no device subscribes.`, pubs);
    }
    const real = realizationsOf(p, m.id);
    const on = [...new Set(real.map((r) => r.bus))];
    const sending = sendingBuses(p, m.id);
    const near = (d: string) => on.filter((bus) => isAttached(deviceById(p, d)!, bus));
    for (const d of pubs) {
      if (carrierBuses(p, m.id, d).length) continue;
      if (near(d).length) add('publisher-off-bus', d, 'Error', `${d} can only receive on ${list(near(d))}.`, `${d} publishes but its port on ${list(near(d))} can only receive.`, [d]);
      else add('publisher-off-bus', d, 'Error', `${d} is on no bus that carries this message.`, `${d} publishes but is on no bus that carries this message.`, [d]);
    }
    for (const d of subs) {
      if (carrierBuses(p, m.id, d).length) continue;
      const others = pubs.filter((x) => x !== d);
      const receiving = near(d).filter((bus) => canReceive(deviceById(p, d)!, bus));
      if (!near(d).length) add('undelivered', d, 'Error', `${d} is on no bus that carries this message.`, `${d} subscribes but is on no bus that carries this message.`, [d, ...others]);
      else if (!receiving.length) add('undelivered', d, 'Error', `${d} can only transmit on ${list(near(d))}.`, `${d} subscribes but its port on ${list(near(d))} can only transmit.`, [d, ...others]);
      else if (pubs.length) {
        add('undelivered', d, 'Error', `${d} is not reached by ${list(pubs)}.`,
          `${d} subscribes on ${list(receiving)}, but ${list(pubs)} ${sending.length ? `sends it only on ${list(sending)}` : 'cannot send it on any bus'}. No bus joins them.`, [d, ...others]);
      }
    }
    // A realization that delivers nothing, although the message may arrive another way.
    if (pubs.length) {
      for (const r of real) {
        if (!busByName(p, r.bus)) continue;
        if (!sending.includes(r.bus)) add('no-sender', r.id, 'Warning', `${r.id} on ${r.bus} has no sender.`, `${r.id} puts it on ${r.bus}, where ${list(pubs)} cannot transmit.`, pubs);
        else if (subs.length && !subs.some((d) => carrierBuses(p, m.id, d).includes(r.bus))) add('no-reach', r.id, 'Warning', `${r.id} on ${r.bus} reaches no subscriber.`, `${r.id} puts it on ${r.bus}, where no subscriber can receive it.`, pubs);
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
