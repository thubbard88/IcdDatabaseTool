import type { Design, Frame, Message, Realization, Role } from '../model/types';
import { frameCodeName } from '../codegen';
import { hardwareIds, connectorsRead, discreteLinksRead, hardwareOf, realizationWhole } from './hardware';
import type { DefinitionRevision, FrameAssignment, InstanceDesign, InstalledDevice, InstalledPort, MessageDefinition, PublishedMessage, SourceMapping, Subscription, Transmission, UnplacedRole } from './types';
import { frameOver } from './values';

/**
 * Turns the design of today into one with shared definitions, and back.
 *
 * Every message gets a definition of its own, also when two have one name:
 * nothing is merged or guessed. New IDs are made from the old ones, so two
 * people who convert the same folder on two branches get the same records.
 *
 * `toMessages` gives what the calculations of today read. For a design that
 * was only converted it is exactly what it was made from, down to the checksum.
 * Old commits can so be undone, and approvals still found, across the change.
 */

/** The keys that are new on a record. An old one that has a value under such a name keeps it in `aside`. */
export const NEW = {
  message: ['id', 'label', 'state', 'released', 'basedOn', 'origin', 'encodings', 'aside'],
  port: ['id', 'aside'],
  device: ['interfaceRevision', 'redundancy', 'strapped', 'aside'],
  realization: ['port', 'encodingId', 'aside'],
  frame: ['of'],
  mapping: ['subscriptionId', 'frameId', 'port', 'unassigned', 'aside'],
};

const split = (x: object, keys: string[]): { rest: object; aside?: Record<string, unknown> } => {
  const [mine, others] = [true, false].map((want) => Object.entries(x).filter(([k]) => keys.includes(k) === want));
  return mine.length ? { rest: Object.fromEntries(others), aside: Object.fromEntries(mine) } : { rest: x };
};
/** The record without the new keys, which are in `aside` if it had any. */
export const setAside = <T extends object>(x: T, keys: string[]): T & { aside?: Record<string, unknown> } => {
  const { rest, aside } = split(x, keys);
  return { ...rest, ...(aside ? { aside } : {}) } as T & { aside?: Record<string, unknown> };
};
/** The other way: without what is new, and with what was set aside. */
export const bringBack = <T extends { aside?: Record<string, unknown> }>(x: T, keys: string[]): object => ({ ...split(x, keys).rest, ...x.aside });

export const numberOf = (id: string, prefix: string) => (id.startsWith(prefix) ? id.slice(prefix.length) : id);
/** Only damaged data can ask for the same ID twice. The later one is told apart, so that nothing refers to two records. */
function unique(): (id: string) => string {
  const given = new Set<string>();
  return (id) => {
    let next = id;
    for (let n = 2; given.has(next); n++) next = `${id}.${n}`;
    given.add(next);
    return next;
  };
}

/** The IDs of the shared frames of an encoding. Each keeps the number of the frame it is made from, which was never used for another. */
export function sharedFrameIds(encodingId: string, frames: { id: string }[]): string[] {
  const numbers = frames.map((f) => /-F(\d+)$/.exec(f.id)?.[1]);
  const clear = numbers.every((n) => n !== undefined) && new Set(numbers).size === numbers.length;
  return frames.map((_, i) => `${encodingId}-F${clear ? numbers[i] : i + 1}`);
}

/** One receiver of one instance is the same subscription wherever it is made, so its ID needs no number of its own. */
export const subscriptionId = (messageId: string, device: string) => `ICD-SUB-${numberOf(messageId, 'ICD-MSG-')}-${numberOf(device, 'ICD-DEV-')}`;

export function toInstances(old: Design): InstanceDesign {
  const { messages, roles, realizations, devices, mappings, ...rest } = old;
  const [definitionId, subId] = [unique(), unique()];

  const known = new Set(messages.map((m) => m.id));
  const publishers = new Map<string, string[]>();
  const subscriptions: Subscription[] = [];
  const unplaced: UnplacedRole[] = [];
  for (const [messageId, row] of Object.entries(roles)) {
    const entries = Object.entries(row);
    if (!entries.length) unplaced.push({ messageId });
    for (const [device, role] of entries) {
      if (!role || !known.has(messageId)) unplaced.push({ messageId, device, role });
      else if (role === 'P') publishers.set(messageId, [...(publishers.get(messageId) ?? []), device]);
      else subscriptions.push({ id: subId(subscriptionId(messageId, device)), messageId, device });
    }
  }

  // With two messages of one ID the first counts, as it does everywhere else.
  const first = new Map<string, MessageDefinition>();
  const definitions = messages.map((m): MessageDefinition => {
    const id = definitionId(`ICD-DEF-${numberOf(m.id, 'ICD-MSG-')}`);
    const { id: _own, ...content } = m;
    const revision: DefinitionRevision = { ...setAside(content, NEW.message), id: `${id}-R1`, label: '1', state: 'working', encodings: [] };
    const definition = { id, revisions: [revision] };
    if (!first.has(m.id)) first.set(m.id, definition);
    return definition;
  });
  const encodingIds = new Map(definitions.map((x) => [x.id, unique()]));

  return {
    ...rest,
    devices: devices.map((x): InstalledDevice => ({
      ...setAside(x, NEW.device), ports: x.ports.map((port, i): InstalledPort => ({ ...setAside(port, NEW.port), id: `P${i + 1}` })),
    })),
    mappings: mappings.map((m): SourceMapping => setAside(m, NEW.mapping)),
    definitions, interfaces: [],
    messages: messages.map((m, i): PublishedMessage => {
      const by = publishers.get(m.id) ?? [];
      return { id: m.id, definition: definitions[i].revisions[0].id, ...(by.length === 1 ? { publisher: by[0] } : by.length ? { publishersToSettle: by } : {}) };
    }),
    subscriptions,
    realizations: realizations.map((r): Transmission => {
      const own = setAside(r, NEW.realization);
      const definition = first.get(r.messageId);
      // Nothing to share: its message is gone, or it has no frames.
      if (!definition || !r.frames.length) return own;
      const encodingId = encodingIds.get(definition.id)!(`${definition.id}-E${numberOf(r.id, 'ICD-PHY-')}`);
      const ids = sharedFrameIds(encodingId, r.frames);
      definition.revisions[0].encodings.push({ id: encodingId, frames: r.frames.map((f, i) => ({ ...f, id: ids[i] })) });
      return { ...own, encodingId, frames: r.frames.map((f, i): FrameAssignment => ({ id: f.id, of: ids[i] })) };
    }),
    ...(unplaced.length ? { unplaced } : {}),
  };
}

/** What the workbench of today reads. What it has no place for, such as interfaces, is left out. */
export function toMessages(d: InstanceDesign): Design {
  const { definitions: _definitions, interfaces: _interfaces, messages, subscriptions, realizations, devices, mappings, unplaced, ...rest } = d;
  // Looked up for each message and frame, of which there are thousands. Of two with one ID the first holds, as in `values`.
  const first = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x] as const).reverse());
  const revisions = first(d.definitions.flatMap((x) => x.revisions));
  const byId = first(messages);
  const rows = new Map<string, Map<string, Role>>();
  const rowOf = (id: string) => rows.get(id) ?? rows.set(id, new Map()).get(id)!;
  for (const m of messages) for (const x of m.publishersToSettle ?? (m.publisher === undefined ? [] : [m.publisher])) rowOf(m.id).set(x, 'P');
  for (const s of subscriptions) rowOf(s.messageId).set(s.device, 'S');
  for (const u of unplaced ?? []) {
    const row = rowOf(u.messageId);
    if (u.device !== undefined) row.set(u.device, u.role as Role);
  }

  const hardware = hardwareOf(d);
  return {
    ...rest,
    discreteLinks: discreteLinksRead(hardware, d.discreteLinks), connectors: connectorsRead(hardware, d.connectors),
    devices: devices.map((x) => ({ ...bringBack(x, NEW.device), ports: x.ports.map((port) => bringBack(port, NEW.port)) }) as Design['devices'][number]),
    mappings: mappings.map((m) => bringBack(m, NEW.mapping) as Design['mappings'][number]),
    messages: messages.map((m): Message => ({ name: m.id, subsystemId: '', signalIds: [], requirements: [], ...bringBack(revisions.get(m.definition) ?? {}, NEW.message), id: m.id })),
    // Not built by assignment: a device in old data can have a name such as "__proto__".
    roles: Object.fromEntries([...rows].map(([id, row]) => [id, Object.fromEntries(row)])),
    realizations: realizations.map((r) => {
      const { frames, ...own } = r;
      const m = byId.get(r.messageId);
      const definition = m && revisions.get(m.definition);
      const encoding = definition?.encodings.find((e) => e.id === r.encodingId);
      const whole = frames.flatMap((f) => { const x = f.of === undefined ? (f as Frame) : frameOver(encoding?.frames.find((y) => y.id === f.of), f); return x ? [x] : []; });
      const back = realizationWhole(hardware, { ...bringBack(own, NEW.realization), frames: whole } as Realization);
      if (!m?.code) return back;
      const name = definition?.name ?? m.id;
      return { ...back, frames: whole.map((f) => (f.code ? { ...f, code: { ...f.code, name: `${frameCodeName(back, f, name)}_${m.code}` } } : f)) };
    }),
  };
}

/** Every ID that is given to more than one record. */
export function repeatedRecordIds(d: InstanceDesign): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  const count = (id: string) => { (seen.has(id) ? twice : seen).add(id); };
  for (const x of [...d.definitions, ...d.interfaces]) { count(x.id); x.revisions.forEach((r) => count(r.id)); }
  for (const x of [...d.messages, ...d.subscriptions, ...d.devices, ...d.signals, ...d.buses]) count(x.id);
  for (const r of d.realizations) { count(r.id); r.frames.forEach((f) => count(f.id)); r.channels?.forEach((c) => count(c.id)); }
  for (const x of d.devices) x.ports.forEach((port) => count(`${x.id} ${port.id}`));
  // A part has the same ID in every revision that has it, and nowhere else.
  for (const x of d.definitions) {
    for (const r of x.revisions) { const here = r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]); here.filter((id, i) => here.indexOf(id) < i).forEach((id) => twice.add(id)); }
    new Set(x.revisions.flatMap((r) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]))).forEach(count);
  }
  for (const x of d.interfaces) {
    for (const r of x.revisions) { const here = [...[...r.outputs, ...r.inputs].map((o) => o.id), ...hardwareIds(r.hardware)]; here.filter((id, i) => here.indexOf(id) < i).forEach((id) => twice.add(id)); }
    new Set(x.revisions.flatMap((r) => [...[...r.outputs, ...r.inputs].map((o) => o.id), ...hardwareIds(r.hardware)])).forEach(count);
  }
  return [...twice];
}
