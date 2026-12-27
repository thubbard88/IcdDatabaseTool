import type { Message, Project, Realization, SoftwareMapping } from '../../core/model/types';
import type { Records } from './instances/types';
import { deviceById, mappingOf, messageById, messagesAt, roleOf } from './lookup';
import { pathKey, pathsByMessage, placeOf, placeRecords, type PathAt } from './bindings/paths';
import { once } from './once';
import { beyondPath, same } from './diff';
import { list, publishersOf } from './routing';
import { signalVariables } from './discreteVariables';

/**
 * Several LRUs that send one message definition are the sources of its signals.
 * Each has a message of its own, so whatever goes by message goes by source
 * already. Here is whether there are several, so that the source is named, and
 * which software variable is for which of them. Where no definition has two
 * instances nothing is named, and everything reads as it did.
 */

const NONE: ReadonlySet<string> = new Set();
const pair = (id: string, device: string) => JSON.stringify([id, device]);
const idOf = (p: Project, device: string) => deviceById(p, device)?.uid ?? device;

const known = once((r: Records) => {
  const definitionOf = new Map(r.definitions.flatMap((d) => d.revisions.map((x) => [x.id, d.id] as const)));
  const instances = new Map<string, Set<string>>();
  for (const m of r.messages) {
    // Two LRUs can be at different revisions of one definition.
    const id = definitionOf.get(m.definition);
    if (id !== undefined) instances.set(id, (instances.get(id) ?? new Set()).add(m.id));
  }
  /** By message, all instances of its definition. Only where there are several. */
  const siblings = new Map([...instances.values()].flatMap((all) => (all.size > 1 ? [...all].map((id) => [id, all] as const) : [])));
  const subscription = new Map<string, string>();
  const messageOf = new Map<string, string>();
  /** By device, the messages it reads whose definition has several instances. */
  const reads = new Map<string, string[]>();
  for (const s of r.subscriptions) {
    messageOf.set(s.id, s.messageId);
    const key = pair(s.messageId, s.device);
    if (subscription.has(key)) continue;
    subscription.set(key, s.id);
    if (siblings.has(s.messageId)) reads.set(s.device, [...(reads.get(s.device) ?? []), s.messageId]);
  }
  const several = new Map([...reads].map(([device, ids]) => [device, new Set(ids.filter((id) => ids.some((x) => x !== id && siblings.get(id)!.has(x))))] as const));
  return { siblings, subscription, messageOf, several };
});
const knownOf = (p: Project) => p.records && known(p.records);

/** Whether other LRUs publish the same definition, each in a message of its own. */
export const isShared = (p: Project, messageId: string): boolean => !!knownOf(p)?.siblings.has(messageId);
/** The same for all instances of one definition, and for no other message. */
export const definitionKey = (p: Project, messageId: string): string => [...(knownOf(p)?.siblings.get(messageId) ?? [messageId])][0];

/** Subscription.id of a device to a message. */
export const subscriptionOf = (p: Project, messageId: string, device: string): string | undefined => knownOf(p)?.subscription.get(pair(messageId, idOf(p, device)));
/** Message.id of a subscription. */
export const messageOf = (p: Project, subscriptionId: string): string | undefined => knownOf(p)?.messageOf.get(subscriptionId);
/** The messages that a device reads beside another instance of the same definition. */
export function severalSources(p: Project, device: string): ReadonlySet<string> {
  const several = knownOf(p)?.several;
  return (several?.size ? several.get(idOf(p, device)) : undefined) ?? NONE;
}

/**
 * The messages by which a device receives a signal, where it gets it from different LRUs in messages that are not all of
 * one definition. Each of them is a value of its own, and can have a variable of its own. None where there is one source,
 * or where the several are instances of one definition, which `severalSources` tells.
 */
export function otherSources(p: Project, device: string, signalId: string): Message[] {
  if (!p.records) return [];
  const all = messagesAt(p, device).filter((m) => m.signalIds.includes(signalId) && roleOf(p, m.id, device) === 'S');
  if (all.length < 2 || new Set(all.map((m) => definitionKey(p, m.id))).size < 2) return [];
  return new Set(all.map((m) => list(publishersOf(p, m))).filter(Boolean)).size < 2 ? [] : all;
}

/** By device and signal, the subscriptions that have a variable by name. Asked for every signal at every device, so not looked for among all mappings each time. */
const named = once((mappings: Project['mappings']) => {
  const out = new Map<string, Set<string>>();
  for (const m of mappings) {
    if (m.subscriptionId === undefined) continue;
    const key = pair(m.signalId, m.device);
    const same = out.get(key);
    if (same) same.add(m.subscriptionId);
    else out.set(key, new Set([m.subscriptionId]));
  }
  return out;
});

/**
 * Whether one of those has been given a variable by name. Until then the sources share the one variable they always had,
 * and everything reads as it did.
 */
export function namedApart(p: Project, device: string, signalId: string): boolean {
  const all = named(p.mappings);
  const own = all.size ? all.get(pair(signalId, device)) : undefined;
  return !!own && otherSources(p, device, signalId).some((m) => !isShared(p, m.id) && own.has(subscriptionOf(p, m.id, device)!));
}

/** Who publishes a message, where that has to be said to tell it from others of its definition. */
export function sourceOf(p: Project, messageId: string): string | undefined {
  const m = isShared(p, messageId) ? messageById(p, messageId) : undefined;
  return m && (list(publishersOf(p, m)) || 'nobody');
}
/** " from ADC-L", or nothing where there is one source. */
export const fromSource = (p: Project, messageId: string): string => { const x = sourceOf(p, messageId); return x === undefined ? '' : ` from ${x}`; };

/**
 * What the name of a message does not say, where others go by the same one: instances of its definition, or messages of
 * LRUs that were set up one by one and share nothing yet. `id` while its publisher does not tell it apart either.
 */
const beside = once((p: Project) => {
  const named = new Map<string, Message[]>();
  for (const m of p.messages) { const same = named.get(m.name); if (same) same.push(m); else named.set(m.name, [m]); }
  const out = new Map<string, { from: string; id: boolean }>();
  for (const same of named.values()) {
    if (same.length < 2 && !isShared(p, same[0].id)) continue;
    const from = same.map((m) => list(publishersOf(p, m)));
    const times = new Map<string, number>();
    for (const x of from) times.set(x, (times.get(x) ?? 0) + 1);
    same.forEach((m, i) => out.set(m.id, { from: from[i], id: !from[i] || times.get(from[i])! > 1 }));
  }
  return out;
});
const withId = (p: Project, m: Message) => (beside(p).get(m.id)?.id ? ` (${m.id})` : '');
/** Who publishes a message, where its name does not say which one is meant. Nothing while nobody does. */
export const publishedBy = (p: Project, m: Message): string | undefined => beside(p).get(m.id)?.from || undefined;
/** "ADC-L.AirData_Status", or the name alone where that says it. For display: nothing refers to it. */
export const calledWithSource = (p: Project, m: Message): string => { const from = publishedBy(p, m); return (from ? `${from}.` : '') + m.name + withId(p, m); };
/** The same in a sentence: "AirData_Status from ADC-L". */
export const messageText = (p: Project, m: Message): string => { const from = publishedBy(p, m); return m.name + (from ? ` from ${from}` : '') + withId(p, m); };
/** "AirData_Status from ADC-L on CAN-A": what a realization is called wherever its ID alone would say nothing. */
export const realizationText = (p: Project, r: Pick<Realization, 'messageId' | 'bus'>): string => { const m = messageById(p, r.messageId); return `${m ? messageText(p, m) : r.messageId} on ${r.bus}`; };
/** One text for each definition: "AirData_Status from ADC-L, ADC-C and ADC-R". */
export function messageTexts(p: Project, messages: Message[]): string[] {
  const together = new Map<string, Message[]>();
  for (const m of messages) { const key = definitionKey(p, m.id); const same = together.get(key); if (same) same.push(m); else together.set(key, [m]); }
  return [...together.values()].map((all) => (all.length === 1 ? messageText(p, all[0]) : `${all[0].name} from ${list(all.map((m) => sourceOf(p, m.id) ?? 'nobody'))}`));
}

/** Every mapping of a device and signal, once one names its source or its path. */
const bySource = once((all: SoftwareMapping[]) => {
  const out = new Map<string, SoftwareMapping[]>();
  if (all.some((m) => m.subscriptionId || m.frameId !== undefined || m.unassigned)) for (const m of all) { const key = pair(m.signalId, m.device); const same = out.get(key); if (same) same.push(m); else out.set(key, [m]); }
  return out;
});

/** A variable that does not say which of several sources it is for, and the sources that have none of their own. */
export interface OpenVariable {
  mapping: SoftwareMapping;
  sources: Message[];
}
/** The variables of a device that Checks asks about, because it reads their signal from several LRUs. */
export function openVariables(p: Project, device: string): OpenVariable[] {
  const several = severalSources(p, device);
  if (!several.size) return [];
  const all = messagesAt(p, device);
  return signalVariables(p).filter((m) => m.device === device && !m.subscriptionId && m.frameId === undefined && !m.unassigned).flatMap((mapping) => {
    const holding = all.filter((m) => m.signalIds.includes(mapping.signalId));
    if (holding.some((m) => roleOf(p, m.id, device) === 'P')) return [];
    const read = holding.filter((m) => several.has(m.id) && holding.some((x) => x !== m && definitionKey(p, x.id) === definitionKey(p, m.id)));
    const taken = new Set(p.mappings.filter((m) => m.device === device && m.signalId === mapping.signalId).map((m) => m.subscriptionId));
    const sources = read.filter((m) => !taken.has(subscriptionOf(p, m.id, device)));
    return sources.length ? [{ mapping, sources }] : [];
  });
}
/** The variables as those of one source. One that had a path, or was to be given one, gets the one path there, or is left for a person to assign. */
export const givenSource = (p: Project, device: string, of: OpenVariable[], messageId: string): Project => {
  const subscriptionId = subscriptionOf(p, messageId, device);
  const given = (m: SoftwareMapping): SoftwareMapping => {
    const { frameId, port: _port, unassigned, ...rest } = m;
    if (frameId === undefined && !unassigned) return { ...m, subscriptionId };
    const [path, ...more] = pathsByMessage(p, device, m.signalId, messageId);
    return { ...rest, subscriptionId, ...(path && !more.length ? { frameId: path.frameId, port: path.port } : { unassigned: true as const }) };
  };
  return { ...p, mappings: p.mappings.map((m) => (of.some((x) => x.mapping === m) ? given(m) : m)) };
};

/**
 * The variables of a device that none of its tables shows: the source or the path they are for is gone, it no longer gets
 * their signal at all, or nobody has said which path they are for. With each, the sources it receives that signal from
 * now, and has no variable for. Of the paths there are to choose from, `variablesAside` of bindings/follow.ts has all.
 */
export function lostVariables(p: Project, device: string): OpenVariable[] {
  const all = messagesAt(p, device).filter((m) => roleOf(p, m.id, device) !== '');
  const uid = idOf(p, device);
  const held = new Set(p.records?.subscriptions.filter((s) => s.device === uid).map((s) => s.id));
  const lost = (m: SoftwareMapping) => m.unassigned || (m.frameId !== undefined && placeOf(p, m).at !== 'path');
  const free = (m: SoftwareMapping, x: Message) => {
    if (mappingFor(p, device, m.signalId, x.id)) return false;
    if (m.frameId === undefined && !m.unassigned) return true;
    const paths = pathsByMessage(p, device, m.signalId, x.id);
    return paths.length === 1 && !mappingFor(p, paths[0]);
  };
  return signalVariables(p)
    .filter((m) => m.device === device && (lost(m) || (m.subscriptionId ? !held.has(m.subscriptionId) : !all.some((x) => x.signalIds.includes(m.signalId)))))
    .map((mapping) => ({ mapping, sources: all.filter((x) => roleOf(p, x.id, device) === 'S' && x.signalIds.includes(mapping.signalId) && free(mapping, x)) }));
}

/**
 * Whether a variable that names no source is for this one of several. It is for what the device publishes itself, or
 * else for the lowest subscription ID: the order of a list must not move it. `subscribe` writes the ID down when a
 * second source comes, so this only decides where that has not happened.
 */
function takesUnnamed(p: Project, device: string, signalId: string, messageId: string): boolean {
  if (roleOf(p, messageId, device) !== 'S') return true;
  const siblings = knownOf(p)!.siblings.get(messageId)!;
  const own = subscriptionOf(p, messageId, device) ?? '';
  return !messagesAt(p, device).some((m) => m.id !== messageId && siblings.has(m.id) && m.signalIds.includes(signalId)
    && (roleOf(p, m.id, device) === 'P' || (subscriptionOf(p, m.id, device) ?? '') < own));
}

/**
 * Whether a variable that says neither source nor path can be for the value that a message brings: one that is sent, or one
 * that is received and has no variable that names its source.
 */
export function takesOpen(p: Project, device: string, signalId: string, messageId: string): boolean {
  const subscription = roleOf(p, messageId, device) === 'P' ? undefined : subscriptionOf(p, messageId, device);
  if (subscription !== undefined && bySource(signalVariables(p)).get(pair(signalId, device))?.some((m) => m.subscriptionId === subscription)) return false;
  return !isShared(p, messageId) || takesUnnamed(p, device, signalId, messageId);
}

/**
 * The flight software variable of one path, and never that of another.
 *
 * Without a path it is that of the value which a message brings: one that says no path, as in a project from before, or
 * the one that every path of the value has. Where the paths have different ones, or some have none, there is no answer.
 * Nor is there for one that is marked `unassigned`. Who shows or writes a name for a path asks by the path.
 */
export function mappingFor(p: Project, path: PathAt): SoftwareMapping | undefined;
export function mappingFor(p: Project, device: string, signalId: string, messageId: string): SoftwareMapping | undefined;
export function mappingFor(p: Project, at: string | PathAt, signalId = '', messageId = ''): SoftwareMapping | undefined {
  if (typeof at !== 'string') {
    const here = placeRecords(p, signalVariables(p)).on.get(pathKey({ ...at, device: idOf(p, at.device) }));
    return here?.find((m) => m.frameId !== undefined) ?? here?.[0];
  }
  const all = bySource(signalVariables(p));
  // Asked for every signal of every LRU, so a project with nothing to tell apart is done here.
  if (!all.size && !isShared(p, messageId)) return mappingOf(p, at, signalId);
  const mine = all.size ? all.get(pair(signalId, at)) ?? [] : [mappingOf(p, at, signalId)].filter((m) => m !== undefined);
  if (!mine.length) return undefined;
  const sent = roleOf(p, messageId, at) === 'P';
  const subscription = sent ? undefined : subscriptionOf(p, messageId, at);
  const own = mine.filter((m) => m.subscriptionId === subscription && (sent || subscription !== undefined));
  const withPath = own.filter((m) => m.frameId !== undefined);
  if (withPath.length) {
    const each = pathsByMessage(p, at, signalId, messageId).map((x) => withPath.find((m) => m.frameId === x.frameId && m.port === x.port));
    if (each.some(Boolean)) return each.every((m) => m && same(beyondPath(m), beyondPath(each[0]!))) ? each[0] : undefined;
  }
  const bare = (m: SoftwareMapping) => m.frameId === undefined && !m.unassigned;
  return own.find(bare) ?? (takesOpen(p, at, signalId, messageId) ? mine.find((m) => bare(m) && !m.subscriptionId) : undefined);
}
