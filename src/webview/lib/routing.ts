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

/** Buses that carry a message and that the device is attached to. */
export function carrierBuses(p: Project, messageId: string, device: string): string[] {
  const d = deviceById(p, device);
  if (!d) return [];
  const names = realizationsOf(p, messageId).map((r) => r.bus).filter((bus) => isAttached(d, bus));
  return [...new Set(names)];
}

export const publishersOf = (p: Project, m: Message) => p.devices.filter((d) => roleOf(p, m.id, d.id) === 'P').map((d) => d.id);
export const subscribersOf = (p: Project, m: Message) => p.devices.filter((d) => roleOf(p, m.id, d.id) === 'S').map((d) => d.id);

/** Subscribers that receive the message over this particular bus. */
export const receiversOn = (p: Project, m: Message, bus: string) =>
  subscribersOf(p, m).filter((d) => carrierBuses(p, m.id, d).includes(bus));

export const nextRole = (r: Role): Role => (r === '' ? 'P' : r === 'P' ? 'S' : '');

export interface RoutingIssue {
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
    const add = (level: RoutingIssue['level'], text: string, detail: string, devices: string[]) =>
      out.push({ messageId: m.id, name: m.name, text, detail, level, devices });
    if (pubs.length === 0) add('Error', 'No publisher.', 'No device publishes this message.', subs);
    if (pubs.length > 1) add('Error', `${pubs.length} publishers. A logical message needs exactly one.`, `${pubs.length} devices publish this message. It needs exactly one.`, pubs);
    if (pubs.length > 0 && subs.length === 0) {
      const buses = [...new Set(realizationsOf(p, m.id).map((r) => r.bus))];
      add('Warning', 'Published but no device subscribes.', `Published${buses.length ? ' on ' + buses.join(' and ') : ''} but no device subscribes.`, pubs);
    }
    for (const d of [...pubs, ...subs]) {
      if (carrierBuses(p, m.id, d).length === 0) {
        const verb = roleOf(p, m.id, d) === 'P' ? 'publishes' : 'subscribes';
        add('Error', `${d} is on no bus that carries this message.`, `${d} ${verb} but is on no bus that carries this message.`, [d, ...pubs.filter((x) => x !== d)]);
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
