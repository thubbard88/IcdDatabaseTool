import type { Bus, Device, Message, Project } from '../../core/model/types';
import { flowsOf, isOpen } from './flows';
import { once } from './once';
import { busByName, canReceive, canTransmit, deviceById, devicesOn, isAttached, list, plural } from './routing';

/**
 * The aircraft at one look: which groups of LRUs there are, which of them exchange messages, and by which kinds of bus.
 * A group is a subsystem. What is delivered is taken from flows.ts, as in the drawing of every LRU, so the two never differ.
 */

/** The LRUs that belong to no subsystem. An ID of a subsystem is never empty. */
export const NO_SUBSYSTEM = '';

export interface Group { id: string; name: string; lrus: Device[] }

/** What one bus brings from one group to another. */
export interface Carried { bus: Bus; messages: Message[]; discretes: number }
/** All that one group sends to another, by kind of bus. */
export interface Way { from: string; to: string; kinds: { kind: string; on: Carried[] }[]; messages: number; discretes: number }
/** Messages that a group should get from another and that no wiring delivers, and discrete links that are not wired at both ends. */
export interface Missing { from: string; to: string; messages: Message[]; links: string[] }
/** Two groups on one bus, where one could send to the other and nothing does. */
export interface Silent { a: string; b: string; buses: Bus[] }

/** Two groups that are joined in any way. `a` is the one that sends more of the two. */
export interface Pair {
  id: string;
  a: string;
  b: string;
  /** What `a` sends to `b`, and `b` to `a`. */
  ab?: Way;
  ba?: Way;
  missing: Missing[];
  silent?: Silent;
  /** Kinds of bus that carry something between them, whichever way. */
  kinds: string[];
  /** Whether anything goes, or should go, from `a` to `b` and back. */
  forth: boolean;
  back: boolean;
  /** Messages arrive; or some should and none does; or the two only share a bus. */
  state: 'sent' | 'missing' | 'wired';
  /** One line in the drawing. That two groups share a bus without a message is only said in words, unless one of them has no other line. */
  drawn: boolean;
}

export interface Overview {
  /** From those that send to most groups down to those that receive from most. */
  groups: Group[];
  ways: Way[];
  missing: Missing[];
  silent: Silent[];
  /** Two different groups each. What passes inside one group is only in `ways`. */
  pairs: Pair[];
}

const key = (a: string, b: string) => JSON.stringify([a, b]);

export function overviewOf(p: Project): Overview {
  const members = new Map<string, Device[]>();
  for (const d of p.devices) { const own = members.get(groupOf(p, d)); if (own) own.push(d); else members.set(groupOf(p, d), [d]); }

  const ways = new Map<string, { from: string; to: string; buses: Map<string, Carried> }>();
  const missing = new Map<string, { from: string; to: string; messages: Set<Message>; links: Set<string> }>();
  const lost = (from: string, to: string) => {
    let own = missing.get(key(from, to));
    if (!own) missing.set(key(from, to), own = { from, to, messages: new Set(), links: new Set() });
    return own;
  };
  const carried = (from: string, to: string, name: string): Carried | undefined => {
    const bus = busByName(p, name);
    if (!bus) return undefined;
    let way = ways.get(key(from, to));
    if (!way) ways.set(key(from, to), way = { from, to, buses: new Map() });
    let on = way.buses.get(name);
    if (!on) way.buses.set(name, on = { bus, messages: [], discretes: 0 });
    return on;
  };
  for (const f of flowsOf(p)) {
    const [from, to] = [groupOf(p, deviceById(p, f.publisher)!), groupOf(p, deviceById(p, f.receiver)!)];
    if (isOpen(f)) lost(from, to).messages.add(f.message);
    for (const name of f.buses) { const on = carried(from, to, name); if (on && !on.messages.includes(f.message)) on.messages.push(f.message); }
  }
  for (const l of p.discreteLinks) {
    const [from, to] = [deviceById(p, l.from), deviceById(p, l.to)];
    if (!from || !to || !l.discretes.length) continue;
    const wired = isAttached(from, l.bus) && isAttached(to, l.bus);
    const on = wired ? carried(groupOf(p, from), groupOf(p, to), l.bus) : undefined;
    if (on) on.discretes += l.discretes.length; else lost(groupOf(p, from), groupOf(p, to)).links.add(l.bus);
  }

  const silent = new Map<string, Silent>();
  for (const bus of p.buses) {
    const on = devicesOn(p, bus.name);
    const having = (can: typeof canTransmit) => new Set(on.filter((d) => can(p, d, bus.name)).map((d) => groupOf(p, d)));
    const listen = having(canReceive);
    for (const from of having(canTransmit)) for (const to of listen) {
      if (from === to || ways.has(key(from, to)) || ways.has(key(to, from))) continue;
      const [a, b] = from < to ? [from, to] : [to, from];
      const own = silent.get(key(a, b));
      if (!own) silent.set(key(a, b), { a, b, buses: [bus] }); else if (!own.buses.includes(bus)) own.buses.push(bus);
    }
  }

  const name = (id: string) => p.subsystems.find((s) => s.id === id)?.name ?? 'No subsystem';
  const rank = new Map<string, number>();
  for (const w of ways.values()) if (w.from !== w.to) { rank.set(w.from, (rank.get(w.from) ?? 0) + 1); rank.set(w.to, (rank.get(w.to) ?? 0) - 1); }
  const made = {
    groups: [...members].map(([id, lrus]) => ({ id, name: name(id), lrus })).sort((a, b) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0) || a.name.localeCompare(b.name)),
    ways: [...ways.values()].map(({ from, to, buses }) => {
      const kinds = new Map<string, Carried[]>();
      for (const x of buses.values()) kinds.set(x.bus.protocol, [...(kinds.get(x.bus.protocol) ?? []), x]);
      return {
        from, to, kinds: [...kinds].map(([kind, on]) => ({ kind, on })),
        messages: new Set([...buses.values()].flatMap((x) => x.messages)).size, discretes: [...buses.values()].reduce((n, x) => n + x.discretes, 0),
      };
    }),
    missing: [...missing.values()].map((x) => ({ ...x, messages: [...x.messages], links: [...x.links] })),
    silent: [...silent.values()],
  };
  return { ...made, pairs: pairsOf(made) };
}

/** What a pair or a way is carried by: "ARINC 429 × 3, CAN × 1", with the number of buses of each kind. */
export function kindWords(ways: (Way | undefined)[]): string {
  const buses = new Map<string, Set<string>>();
  for (const w of ways) for (const k of w?.kinds ?? []) buses.set(k.kind, new Set([...(buses.get(k.kind) ?? []), ...k.on.map((x) => x.bus.name)]));
  return [...buses].sort(([a], [b]) => a.localeCompare(b)).map(([kind, on]) => `${kind} × ${on.size}`).join(', ');
}
/** "8 messages and 2 discretes" */
export const sentWords = (w: Way): string => list([...(w.messages || !w.discretes ? [plural(w.messages, 'message')] : []), ...(w.discretes ? [plural(w.discretes, 'discrete')] : [])]);

/** "1 message and 1 discrete link", of what is not delivered by these. */
export function missingWords(of: Missing[]): string {
  const [messages, links] = [new Set(of.flatMap((m) => m.messages)).size, new Set(of.flatMap((m) => m.links)).size];
  return list([...(messages ? [plural(messages, 'message')] : []), ...(links ? [plural(links, 'discrete link')] : [])]);
}

/** How the address of Topology says "No subsystem", as it holds nothing that is empty. */
export const NO_SCOPE = 'none';

const known = once((p: Project) => new Set(p.subsystems.map((s) => s.id)));
/** The subsystem of an LRU. One that names a subsystem which does not exist is in none. */
export const groupOf = (p: Project, d: Device): string => (d.subsystemId !== undefined && known(p).has(d.subsystemId) ? d.subsystemId : NO_SUBSYSTEM);
const groupsIn = once((p: Project) => new Set(p.devices.map((d) => groupOf(p, d))));
/** With all LRUs in one group there would be one box. */
export const hasOverview = (p: Project): boolean => groupsIn(p).size > 1;
/** Whether it is the better first view: a few LRUs are clearer in the drawing of all of them. */
export const startsWithOverview = (p: Project): boolean => p.devices.length > 8 && [...groupsIn(p)].filter((id) => id !== NO_SUBSYSTEM).length > 1;

export const pairId = (a: string, b: string) => (a < b ? key(a, b) : key(b, a));

function pairsOf({ ways, missing, silent }: Omit<Overview, 'pairs'>): Pair[] {
  const out = new Map<string, Pair>();
  const pair = (a: string, b: string): Pair => {
    const id = pairId(a, b);
    let own = out.get(id);
    if (!own) out.set(id, own = { id, a, b, missing: [], kinds: [], forth: false, back: false, state: 'wired', drawn: false });
    return own;
  };
  const size = (w?: Way) => (w ? w.messages + w.discretes : 0);
  for (const w of ways) if (w.from !== w.to) { const x = pair(w.from, w.to); if (x.a === w.from) x.ab = w; else x.ba = w; }
  for (const m of missing) if (m.from !== m.to) pair(m.from, m.to).missing.push(m);
  for (const s of silent) pair(s.a, s.b).silent = s;
  const pairs = [...out.values()].map((x): Pair => {
    const y = size(x.ba) > size(x.ab) ? { ...x, a: x.b, b: x.a, ab: x.ba, ba: x.ab } : x;
    const kinds = [...new Set([y.ab, y.ba].flatMap((w) => w?.kinds.map((k) => k.kind) ?? []))].sort();
    const goes = (from: string, way?: Way) => !!way || (!kinds.length && y.missing.some((m) => m.from === from));
    return { ...y, kinds, forth: goes(y.a, y.ab), back: goes(y.b, y.ba), state: kinds.length ? 'sent' : y.missing.length ? 'missing' : 'wired', drawn: true };
  });
  const joined = new Set(pairs.flatMap((x) => (x.state === 'wired' ? [] : [x.a, x.b])));
  return pairs.map((x) => (x.state === 'wired' && joined.has(x.a) && joined.has(x.b) ? { ...x, drawn: false } : x));
}

/** "FCC-1 to FCC-4, ACE-LA, ACE-RA": three or more that only differ by consecutive numbers are one entry. */
export function shortNames(names: string[]): string[] {
  const out: string[] = [];
  const parts = names.map((n) => /^(.*?)(\d+)$/.exec(n));
  for (let i = 0; i < names.length;) {
    let end = i;
    while (parts[i] && parts[end + 1] && parts[end + 1]![1] === parts[i]![1] && Number(parts[end + 1]![2]) === Number(parts[end]![2]) + 1) end++;
    if (end - i >= 2) out.push(`${names[i]} to ${names[end]}`); else out.push(...names.slice(i, end + 1));
    i = end + 1;
  }
  return out;
}
