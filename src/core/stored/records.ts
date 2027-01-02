import { connectorsKept, connectorsRead, discreteLinksKept, discreteLinksRead, hardwareIn, hardwareOf, ownEverything, realizationsWhole, withInstalled } from '../instances/hardware';
import { convertedFrom, messagesRead, realizationsRead, rowsOf } from '../instances/present';
import { subscriptionId, toInstances } from '../instances/form';
import { toMessages } from '../instances/form';
import type { InstanceDesign, Records, Subscription } from '../instances/types';
import type { Baseline, Design, LastChange, Project } from '../model/types';
import { designOf } from './migrate';
import { again, alike, isStoredDevice, judged, namedDesign, namesOf, settled, stored, type Names, named } from './names';
import { toOldForm } from './oldNames';
import type { StoredProject } from './storedProject';
import { DESIGN_KEYS } from './validate';
import { checksum } from '../sha256';

/**
 * Between a project as it is kept and the one in memory. In memory it holds the records as well, in `records`, and
 * beside them what the workbench reads: messages with their content, roles and whole frames, worked out from them.
 * Only core/designEdits.ts changes either, both at once. Devices and software mappings are the records themselves.
 */

/** Somebody changed what is worked out and not the record behind it. That is never the user's doing. */
export class ChangedDirectlyError extends Error {
  constructor(what: string) {
    super(`This is a fault in ICD Workbench, not in your data: ${what} was changed without the record behind it, so saving would lose the change. Nothing was saved, and nothing is lost: your edits are still here. Undo the last edit and save again, and please report what you did.`);
  }
}

const KEYS = ['definitions', 'interfaces', 'messages', 'subscriptions', 'realizations', 'unplaced'] as const;
export const recordsFrom = (d: InstanceDesign): Records => Object.fromEntries(KEYS.flatMap((k) => (d[k] === undefined ? [] : [[k, d[k]]]))) as unknown as Records;

const portNumber = (id: string | undefined) => Number(/^P(\d+)$/.exec(id ?? '')?.[1] ?? 0);
/** The highest port that a variable or a signal binding names, by the LRU. */
function highestNamed(p: Pick<Design, 'mappings'> & Pick<Project, 'signalBindings'>): Map<string, number> {
  const out = new Map<string, number>();
  for (const x of [...p.mappings, ...(p.signalBindings ?? [])]) if (x.port !== undefined) out.set(x.device, Math.max(out.get(x.device) ?? 0, portNumber(x.port)));
  return out;
}

/**
 * Ports made since it was opened get an ID that no port of the device has, and that no name of it says either: a name that
 * is set aside because its port is gone must not find another port in its place.
 */
function installed(p: Pick<Design, 'devices' | 'mappings'> & Pick<Project, 'signalBindings'>): InstanceDesign['devices'] {
  const { devices } = p;
  let named: Map<string, number> | undefined;
  const next = devices.map((d) => {
    if (d.ports.every((x) => x.id !== undefined)) return d;
    named ??= highestNamed(p);
    let top = Math.max(named.get(d.id) ?? 0, ...d.ports.map((x) => portNumber(x.id)));
    const had = numbered.get(d);
    if (had?.above === top) return had.out;
    const above = top;
    const out = { ...d, ports: d.ports.map((x) => (x.id === undefined ? { ...x, id: `P${(top += 1)}` } : x)) };
    numbered.set(d, { above, out });
    return out;
  });
  return (named ? next : devices) as InstanceDesign['devices'];
}
const numbered = new WeakMap<Design['devices'][number], { above: number; out: Design['devices'][number] }>();

const each = <T,>(xs: T[], f: (x: T) => T): T[] => { const next = xs.map(f); return next.some((x, i) => x !== xs[i]) ? next : xs; };

/** The records with every name that has found its device or bus since turned into its ID. A reference is a name for as long as it leads nowhere. */
const refreshed = (d: Records, names: Names): Records => referring(d, again(names));

/** The records with other references to devices, and to buses. */
export function referring(d: Records, turn: { device: (x: string) => string; realization: <T extends Pick<Records['realizations'][number], 'bus' | 'title' | 'channels'>>(r: T) => T }): Records {
  const messages = each(d.messages, (m) => {
    const publisher = m.publisher === undefined ? undefined : turn.device(m.publisher);
    const several = m.publishersToSettle && each(m.publishersToSettle, turn.device);
    return publisher === m.publisher && several === m.publishersToSettle ? m : { ...m, ...(publisher === undefined ? {} : { publisher }), ...(several ? { publishersToSettle: several } : {}) };
  });
  const subscriptions = each(d.subscriptions, (s): Subscription => {
    const device = turn.device(s.device);
    return device === s.device ? s : { ...s, device, id: s.id === subscriptionId(s.messageId, s.device) ? subscriptionId(s.messageId, device) : s.id };
  });
  const unplaced = d.unplaced && each(d.unplaced, (u) => { const device = u.device === undefined ? undefined : turn.device(u.device); return device === u.device ? u : { ...u, device }; });
  const realizations = each(d.realizations, (r) => turn.realization(r));
  const same = messages === d.messages && subscriptions === d.subscriptions && unplaced === d.unplaced && realizations === d.realizations;
  return same ? d : { ...d, messages, subscriptions, realizations, ...(unplaced ? { unplaced } : {}) };
}

/** The first thing that is not what the records say, or undefined when all of it is. */
function changedDirectly(d: Design, r: Records): string | undefined {
  const messages = messagesRead(r);
  if (messages.length !== d.messages.length) return 'the list of messages';
  const m = d.messages.findIndex((x, i) => x !== messages[i] && !alike(x, messages[i]));
  if (m >= 0) return `the message ${d.messages[m].name}`;
  const hardware = hardwareIn({ devices: d.devices, connectors: d.connectors, records: r });
  const realizations = realizationsWhole(hardware, realizationsRead(r));
  if (realizations.length !== d.realizations.length) return 'the list of realizations';
  const n = d.realizations.findIndex((x, i) => x !== realizations[i] && !alike(x, realizations[i]));
  if (n >= 0) return `the realization ${d.realizations[n].id}`;
  const known = agreed.get(d.roles);
  if (known && known.messages === r.messages && known.subscriptions === r.subscriptions && known.unplaced === r.unplaced) return undefined;
  const rows = rowsOf(r);
  if (rows !== d.roles) {
    const id = [...new Set([...Object.keys(rows), ...Object.keys(d.roles)])].find((k) => !Object.hasOwn(rows, k) || !Object.hasOwn(d.roles, k) || !alike(rows[k], d.roles[k]));
    if (id !== undefined) return `the routing of ${id}`;
  }
  agreed.set(d.roles, r);
  return undefined;
}
const agreed = new WeakMap<Design['roles'], Records>();

/** Records that say what the design says, for one in stored form. `names` are those of the working design of a project. */
function settledRecords(d: Design, names?: () => Names): Records | undefined {
  const { records } = d;
  if (!records) return undefined;
  const wrong = changedDirectly(d, records);
  if (!wrong) return records;
  const next = names ? refreshed(records, names()) : records;
  if (next === records || changedDirectly(d, next)) throw new ChangedDirectlyError(wrong);
  return next;
}

const designs = new WeakMap<Design, InstanceDesign>();
/** A design as it is kept, from one in stored form. One without records, as from before there were any, is converted. */
export function instancesOf(given: Design, names?: () => Names): InstanceDesign {
  const had = designs.get(given);
  if (had) return had;
  const d = withInstalled(hardwareIn(given), given);
  // A committed design can hold more than is known here, from a newer version. That stays.
  const { records: _own, ...held } = d;
  const plain: Design = 'history' in d ? designOf(d as Project) : held;
  const records = settledRecords(d, names);
  let next: InstanceDesign;
  const { roles: _roles, ...rest } = plain;
  if (records) next = { ...rest, ...wiresKept(d), devices: installed(d), ...records } as InstanceDesign;
  else { next = toInstances(ownEverything(plain)); convertedFrom(next, d); }
  designs.set(given, next);
  return next;
}

/** Discrete links and connectors as they are kept. What the description says of them has to be what they say. */
function wiresKept(d: Design): Pick<InstanceDesign, 'discreteLinks' | 'connectors'> {
  const hardware = hardwareIn(d);
  const next = { discreteLinks: discreteLinksKept(hardware, d.discreteLinks), connectors: connectorsKept(hardware, d.connectors) };
  const links = next.discreteLinks === d.discreteLinks ? d.discreteLinks : discreteLinksRead(hardware, next.discreteLinks);
  const link = d.discreteLinks.find((x, i) => x !== links[i] && !alike(x, links[i]));
  if (link) throw new ChangedDirectlyError(`the discrete link ${link.discretes[0]?.name ?? link.bus}`);
  const connectors = next.connectors === d.connectors ? d.connectors : connectorsRead(hardware, next.connectors);
  const connector = d.connectors.find((x, i) => x !== connectors[i] && !alike(x, connectors[i]));
  if (connector) throw new ChangedDirectlyError(`the connector ${connector.ref}`);
  return next;
}

const presents = new WeakMap<InstanceDesign, Design>();
/** What is read of a design as it is kept, with its records. */
export function designRead(d: InstanceDesign): Design {
  const had = presents.get(d);
  if (had) return had;
  const { definitions: _d, interfaces: _i, subscriptions: _s, unplaced: _u, ...rest } = d;
  const records = recordsFrom(d);
  const hardware = hardwareOf(d);
  const read: Design = {
    ...rest, messages: messagesRead(records), roles: rowsOf(records), realizations: realizationsWhole(hardware, realizationsRead(records)),
    discreteLinks: discreteLinksRead(hardware, d.discreteLinks), connectors: connectorsRead(hardware, d.connectors), records,
  };
  // In one order, so that a design reads the same however it was put together.
  const next = { ...Object.fromEntries(DESIGN_KEYS.flatMap((k) => (read[k] === undefined ? [] : [[k, read[k]]]))), ...read };
  presents.set(d, next);
  designs.set(next, d);
  return next;
}

/** Any version of a design as it is kept: a project, its committed design, a release, or one from the history. */
export type AnyDesign = Design | InstanceDesign | Project;
export const isKept = (d: AnyDesign): d is InstanceDesign => 'definitions' in d;
export const keptDesign = (d: AnyDesign): InstanceDesign => (isKept(d) ? d : 'committed' in d ? designOfStored(keptToShow(d)) : instancesOf(d));
/** The same in stored form with what is read of it. */
export const readDesign = (d: AnyDesign): Design => (isKept(d) ? designRead(d) : 'committed' in d ? stored(d) : d);

/** What a release froze, by the form it was released in. The release itself is not touched. */
export const snapshotRead = (b: Baseline): Design | undefined => b.snapshot && readDesign(b.snapshot);
/** The design a release froze, with the names it had then. */
export const namedSnapshot = (b: Baseline): Design | undefined => { const d = snapshotRead(b); return d && (b.format ? namedDesign(d) : d); };

/** The checksums that one design had in the forms of before, so that what was said of it then is found: format 2, and before devices had IDs. */
export function sumsBefore(d: InstanceDesign): string[] {
  const read = toMessages(d);
  return [checksum(read), checksum(toOldForm(read, undefined, true).design)];
}

const kepts = new WeakMap<Project, StoredProject>();
/** The project as it is kept. Throws when something that is worked out was changed directly. */
export function kept(given: Project): StoredProject {
  const p = stored(given);
  const had = kepts.get(p);
  if (had) return had;
  const { messages: _m, roles: _r, realizations: _z, records: _own, committed, ...rest } = p;
  let next: StoredProject;
  try { next = { ...rest, ...instancesOf(p, () => namesFor(given)), committed: committed && instancesOf(committed) } as StoredProject; } catch (e) { judged(p, false); throw e; }
  judged(p, true);
  kepts.set(p, next);
  return next;
}

/**
 * A project on its way between the workbench and the extension: as it is kept. One with the fault that `kept` refuses goes
 * as it is, so that the host holds the unsaved edits all the same, and refuses to store them with that message.
 */
export type Sent = StoredProject | Project;
export function toSend(p: Project): Sent {
  try { return kept(p); } catch (e) { if (e instanceof ChangedDirectlyError) return stored(p); throw e; }
}
export const received = (s: Sent): Project => ('definitions' in s ? opened(s) : s);

/**
 * The same for showing what is pending, who changed what and what a release would hold. With a fault such as the one that
 * `kept` refuses, it goes by what is on screen, so that the screens stay up and the edits can be seen. Never to be stored.
 */
export function keptToShow(p: Project): StoredProject {
  try { return kept(p); } catch (e) {
    if (!(e instanceof ChangedDirectlyError)) throw e;
    const s = stored(p);
    const had = shownInstead.get(s);
    if (had) return had;
    const next = kept(asRead(s));
    shownInstead.set(s, next);
    return next;
  }
}
const shownInstead = new WeakMap<Project, StoredProject>();

/** A design by what is read of it alone, as one from before there were records. What only records can say is not in it. */
export function asRead<D extends Design>(given: D): D {
  const d = ownEverything(given);
  const { records: _own, ...rest } = d;
  return {
    ...rest,
    devices: d.devices.map(({ interfaceRevision: _i, redundancy: _r, strapped: _s, ...x }) => ({ ...x, ports: x.ports.map(({ id: _id, ...port }) => port) })),
    mappings: d.mappings.map(({ subscriptionId: _s, frameId: _f, port: _p, unassigned: _u, ...m }) => m),
  } as unknown as D;
}

/** The project in memory, by ID. `named` goes on top of it for the screens. */
export function opened(s: StoredProject): Project {
  const { definitions: _d, interfaces: _i, subscriptions: _s, unplaced: _u, committed, ...rest } = s;
  const p = { ...rest, ...designRead(designOfStored(s)), committed: designRead(committed) } as unknown as Project;
  if (stored(p) === p) kepts.set(p, s);
  return p;
}

const DESIGN_ONLY = ['signals', 'subsystems', 'definitions', 'interfaces', 'messages', 'devices', 'buses', 'realizations', 'subscriptions', 'unplaced', 'mappings', 'discreteLinks', 'connectors', 'connectorTypes', 'samplingMethods', 'deviceTypes', 'busTypes', 'requirementIds', 'sourceNeeds', 'blocks', 'blockTypes'] as const satisfies readonly (keyof InstanceDesign)[];
export const INSTANCE_KEYS: readonly (keyof InstanceDesign)[] = DESIGN_ONLY;
const storedDesigns = new WeakMap<StoredProject, InstanceDesign>();
/** The design of a kept project, without its bookkeeping. */
export function designOfStored(s: StoredProject): InstanceDesign {
  const had = storedDesigns.get(s);
  if (had) return had;
  const next = Object.fromEntries(DESIGN_ONLY.flatMap((k) => (s[k] === undefined ? [] : [[k, s[k]]]))) as unknown as InstanceDesign;
  storedDesigns.set(s, next);
  return next;
}

/** The rename of a device or bus needs its references by ID, also those that found their record only lately. */
export const withFreshRecords = (s: Project, shown: Project): Project => (s.records ? { ...s, records: settledRecords(s, () => namesFor(shown)) } : s);

// ---------------------------------------------------------------------------
// For core/designEdits.ts

/** The names in which the working design of a project is read, and those its references are kept by. */
export function namesFor(p: Project): Names {
  const x = p.oldNames && p.devices.length && !p.devices.some(isStoredDevice) ? settled(p) : stored(p);
  return namesOf(x, x);
}

/** The records of a project as they are, or for one without any what they would be. */
export function recordsBehind(p: Project): Records {
  if (p.records) return p.records;
  return recordsFrom(instancesOf(stored(p)));
}

/**
 * What is read after an edit, with the objects the project had for what stayed as it was. Whoever changed those
 * directly must not see that vanish here: it is refused, as saving would refuse it.
 */
export function carriedOver<T extends object>(held: T[], from: readonly T[], to: T[], what: string): T[] {
  if (held.length !== from.length || held.some((x, i) => x !== from[i] && !alike(x, from[i]))) throw new ChangedDirectlyError(what);
  const own = new Map(from.map((x, i) => [x, held[i]]));
  const next = to.map((x) => own.get(x) ?? x);
  return next.length === held.length && next.every((x, i) => x === held[i]) ? held : next;
}

/** A list as an edit gives it, which can be of copies, with the records of before where they say the same. */
function sameWhereAlike<T extends object>(old: readonly T[] | undefined, next: T[]): T[] {
  if (!old || old === next) return next;
  const idOf = (x: T) => (x as { id?: string }).id;
  const had = new Map(old.map((x) => [idOf(x), x]));
  const out = next.map((x, i) => { const own = idOf(x) === undefined ? old[i] : had.get(idOf(x)); return !own ? x : own === x || alike(own, x) ? own : withRevisions(own, x); });
  return out.length === old.length && out.every((x, i) => x === old[i]) ? (old as T[]) : out;
}

const withRevisions = <T extends object>(own: T, x: T): T => { const [a, b] = [own, x] as { revisions?: object[] }[]; return a.revisions && b.revisions ? { ...x, revisions: sameWhereAlike(a.revisions, b.revisions) } : x; };

/** The project on screen with another design, as an edit of the records gives it. What did not change stays the same object. */
export function withDesign(p: Project, given: InstanceDesign): Project {
  const was = designOfStored(keptToShow(p));
  const design = Object.fromEntries(Object.entries(given).map(([k, v]) => [k, Array.isArray(v) ? sameWhereAlike(was[k as keyof InstanceDesign] as object[] | undefined, v as object[]) : v])) as unknown as InstanceDesign;
  const rest = Object.fromEntries(Object.entries(keptToShow(p)).filter(([k]) => !(INSTANCE_KEYS as readonly string[]).includes(k)));
  const next = { ...named(opened({ ...rest, ...design } as StoredProject)) };
  // The rest is as it was, so what is remembered for it still counts.
  for (const k of Object.keys(next) as (keyof Project)[]) {
    const [a, b]: unknown[] = [p[k], next[k]];
    if (a !== b && Array.isArray(a) && Array.isArray(b) && a.length === b.length && b.every((x, i) => x === a[i])) (next as unknown as Record<string, unknown>)[k] = a;
  }
  return { ...next, committed: p.committed, history: p.history, baselines: p.baselines };
}

// ---------------------------------------------------------------------------
// The step from the form before

type Marks = Record<string, LastChange>;

const sha = (value: unknown) => checksum(value).slice(0, 12);

/** Who last saved what, moved to the records that say it now. What a mark no longer described stays so. */
function marksMoved(p: Project, d: InstanceDesign): Marks | undefined {
  if (!p.lastChanged) return undefined;
  const old = p.lastChanged;
  const out: Marks = {};
  const later = (a: LastChange | undefined, b: LastChange) => (!a || b.at > a.at ? b : a);
  const holds = (m: LastChange, value: unknown) => m.content !== undefined && value !== undefined && m.content === sha(value);
  const byId = <T extends { id: string }>(xs: readonly T[]) => new Map(xs.map((x) => [x.id, x] as const).reverse());
  const was = { messages: byId(p.messages), realizations: byId(p.realizations), devices: byId(p.devices) };
  const now = { messages: byId(d.messages), realizations: byId(d.realizations), devices: byId(d.devices), definitions: byId(d.definitions) };
  const heard = new Map<string, Subscription[]>();
  for (const s of d.subscriptions) heard.set(s.messageId, [...(heard.get(s.messageId) ?? []), s]);
  const definitionOf = (messageId: string) => { const m = now.messages.get(messageId); return m && now.definitions.get(m.definition.replace(/-R\d+$/, '')); };
  const put = (key: string, m: LastChange, value: unknown, good: boolean) => {
    const next = { by: m.by, at: m.at, ...(value === undefined ? {} : { content: good ? sha(value) : m.content ?? '' }) };
    out[key] = later(out[key], next);
  };
  for (const [key, m] of Object.entries(old)) {
    const at = key.indexOf('/');
    const [collection, id] = at < 0 ? [key, undefined] : [key.slice(0, at), key.slice(at + 1)];
    if (id === undefined) {
      const good = holds(m, p[collection as keyof Project]);
      if (collection === 'messages') { put('definitions', m, d.definitions, good); put('messages', m, d.messages, good); }
      else if (collection === 'roles') { put('messages', m, d.messages, good); put('subscriptions', m, d.subscriptions, good); }
      else if (collection === 'realizations' || collection === 'devices') put(collection, m, d[collection], good);
      else out[key] = m;
    } else if (collection === 'messages') {
      const good = holds(m, was.messages.get(id));
      const definition = definitionOf(id);
      if (definition) put(`definitions/${definition.id}`, m, definition, good);
      put(`messages/${id}`, m, now.messages.get(id), good);
    } else if (collection === 'roles') {
      const good = holds(m, Object.hasOwn(p.roles, id) ? p.roles[id] : undefined);
      if (now.messages.has(id)) put(`messages/${id}`, m, now.messages.get(id), good);
      for (const s of heard.get(id) ?? []) put(`subscriptions/${s.id}`, m, s, good);
    } else if (collection === 'realizations') {
      const r = now.realizations.get(id);
      const good = holds(m, was.realizations.get(id));
      put(key, m, r, good);
      // Its frames are in the definition now, so whoever changed them changed that.
      const definition = r?.encodingId === undefined ? undefined : definitionOf(r.messageId);
      if (definition) put(`definitions/${definition.id}`, m, definition, good);
    } else if (collection === 'devices') put(key, m, now.devices.get(id), holds(m, was.devices.get(id)));
    else out[key] = m;
  }
  return out;
}

/** A project of format 2 or 3 as format 4 keeps it. The same on every machine. The committed design goes with it, so nothing is pending that was not. */
export function converted(p: Project): StoredProject {
  const s = kept(p);
  const marks = marksMoved(p, designOfStored(s));
  return marks ? { ...s, lastChanged: marks } : s;
}
