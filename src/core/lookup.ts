import type { Bus, Device, Message, Project, Realization, Role, Signal, SoftwareMapping } from './model/types';
import { once } from './once';
import { signalVariables } from './discreteVariables';

/**
 * Finding records by ID without going through the whole list each time. Each
 * index is made once for a list, and an edit makes a new list, so only what
 * was edited is indexed again.
 */

function by<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const same = out.get(keyOf(item));
    if (same) same.push(item);
    else out.set(keyOf(item), [item]);
  }
  return out;
}

const signals = once((items: Signal[]) => by(items, (s) => s.id));
const messages = once((items: Message[]) => by(items, (m) => m.id));
const buses = once((items: Bus[]) => by(items, (b) => b.name));
const devices = once((items: Device[]) => by(items, (d) => d.id));
const places = once((items: Device[]) => by(items.map((d, place) => ({ id: d.id, place })), (d) => d.id));
const realizations = once((items: Realization[]) => by(items, (r) => r.messageId));
const realized = once((items: Realization[]) => by(items, (r) => r.id));
const sentOnBus = once((items: Realization[]) => by(items.filter((r) => !r.example), (r) => r.bus));

const holding = once((items: Message[]) => {
  const out = new Map<string, Message[]>();
  for (const m of items) for (const id of new Set(m.signalIds)) {
    const same = out.get(id);
    if (same) same.push(m);
    else out.set(id, [m]);
  }
  return out;
});
const rank = once((items: Message[]) => by(items.map((message, place) => ({ message, place })), (x) => x.message.id));
/** Message IDs by device, for every role that is set. */
const handled = once((roles: Project['roles']) => {
  const out = new Map<string, string[]>();
  for (const [message, row] of Object.entries(roles)) for (const [device, role] of Object.entries(row)) {
    if (!role) continue;
    const same = out.get(device);
    if (same) same.push(message);
    else out.set(device, [message]);
  }
  return out;
});
const mappings = once((items: SoftwareMapping[]) => {
  const out = new Map<string, Map<string, SoftwareMapping>>();
  for (const m of items) {
    let own = out.get(m.device);
    if (!own) out.set(m.device, (own = new Map()));
    if (!own.has(m.signalId)) own.set(m.signalId, m);
  }
  return out;
});

// A damaged project can hold an ID twice. The first one counts, as with find.
export const signalById = (p: Project, id: string) => signals(p.signals).get(id)?.[0];
export const messageById = (p: Project, id: string) => messages(p.messages).get(id)?.[0];
export const busByName = (p: Project, name: string) => buses(p.buses).get(name)?.[0];
export const deviceById = (p: Project, id: string) => devices(p.devices).get(id)?.[0];
/** By permanent ID, or else by name: an address can hold either, as currentRoute() writes the name of today. */
export const deviceOf = (p: Project, ref: string) => p.devices.find((d) => d.uid === ref) ?? deviceById(p, ref);
export const busOf = (p: Project, ref: string) => p.buses.find((b) => b.id === ref) ?? busByName(p, ref);

/** Realizations that count: examples are left out of routing, loading and timing. */
export const realizationsOf = (p: Project, messageId: string, withExamples = false): Realization[] =>
  (realizations(p.realizations).get(messageId) ?? []).filter((r) => withExamples || !r.example);

export const realizationById = (p: Project, id: string) => realized(p.realizations).get(id)?.[0];
/** What is sent on a bus, in the order of the project. */
export const realizationsOn = (p: Project, bus: string): Realization[] => [...sentOnBus(p.realizations).get(bus) ?? []];

/** What Routing says about a message: each device that has a role in it, by name, whether or not that device exists. */
export const rolesOf = (p: Project, messageId: string): [device: string, role: Exclude<Role, ''>][] =>
  Object.entries(p.roles[messageId] ?? {}).filter((x): x is [string, Exclude<Role, ''>] => !!x[1]);

/** Only what the routing itself says: every object also answers to names such as "constructor", which a device can have. */
export const roleOf = (p: Project, messageId: string, device: string): Role => {
  const row = p.roles[messageId];
  return row && Object.hasOwn(row, device) ? row[device] : '';
};

/** By the row of a message in Routing. An edit of something else leaves the row and the devices as they are, and so this. */
const playing = once((_devices: Device[]) => new WeakMap<object, Partial<Record<Role, readonly Device[]>>>());
/** Devices with this role in a message, in the order of the project. Callers share the result and must not change it. */
export function devicesWith(p: Project, messageId: string, role: Exclude<Role, ''>): readonly Device[] {
  const row = p.roles[messageId];
  if (typeof row !== 'object' || !row) return [];
  const rows = playing(p.devices);
  let known = rows.get(row);
  if (!known) rows.set(row, (known = {}));
  const place = places(p.devices);
  return known[role] ??= rolesOf(p, messageId)
    .flatMap(([id, has]) => (has === role ? place.get(id) ?? [] : []))
    .sort((a, b) => a.place - b.place).map((d) => p.devices[d.place]);
}

/** Messages that hold a signal, in the order of the project. */
export const messagesWith = (p: Project, signalId: string): Message[] => holding(p.messages).get(signalId) ?? [];

/** IDs of the messages each device has a role in, also of those that do not exist. */
export const messageIdsByDevice = (p: Project): ReadonlyMap<string, readonly string[]> => handled(p.roles);

/** Messages a device publishes or receives, in the order of the project. */
export function messagesAt(p: Project, device: string): Message[] {
  const place = rank(p.messages);
  return (handled(p.roles).get(device) ?? []).flatMap((id) => place.get(id) ?? []).sort((a, b) => a.place - b.place).map((x) => x.message);
}

/** The software a device maps a signal to. */
export const mappingOf = (p: Project, device: string, signalId: string): SoftwareMapping | undefined => mappings(signalVariables(p)).get(device)?.get(signalId);
