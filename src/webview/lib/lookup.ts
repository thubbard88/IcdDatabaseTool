import type { Bus, Device, Message, Project, Realization, Role, Signal } from '../model/types';
import { once } from './once';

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

/** Devices with this role in a message, in the order of the project. */
export function devicesWith(p: Project, messageId: string, role: Exclude<Role, ''>): Device[] {
  const place = places(p.devices);
  return Object.entries(p.roles[messageId] ?? {})
    .flatMap(([id, has]) => (has === role ? place.get(id) ?? [] : []))
    .sort((a, b) => a.place - b.place).map((d) => p.devices[d.place]);
}
