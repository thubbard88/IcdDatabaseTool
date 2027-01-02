import { INTEGRATION_KEYS } from './bindings/data';
import { isSoftware } from './blocks/words';
import { blocksInOrder } from './stored/blocksInOrder';
import { KIND_WORD, listSaid, recordName } from './bindings/words';
import { FORM, namedDesign, namesAcross, namesOf, shownKey, shownValue, stored, type Names } from './stored/names';
import { designOfStored, designRead, INSTANCE_KEYS, isKept, keptDesign, keptToShow, namesFor, readDesign, withDesign, type AnyDesign } from './stored/records';
import { referenceProblems } from './stored/validate';
import type { Design, Project, Revision, SourceNeed, SymbolList } from './model/types';
import { asIs, inWords, told } from './changeWords';
import { designSum, findRevision, heads, newIdentity, nextRevision, rewindTo } from './commits';
import { applyChanges, changeId, diff, keyOf, partsOfVariable, valueAt, type Change, type Conflict } from './diff';
import { pathName } from './pathWords';
import { boundsProblems } from './encoding';
import { newlyDangling, nowhere, referencesOf } from './instances/references';
import { answersOf } from './instances/removedTogether';
import type { InstanceDesign } from './instances/types';
import { standingsIn, type Standing } from './people';
import { overlaps } from './layout';
import { retiredInUse } from './routing';
import { keepRemoved } from './usedIds';
import { withBusTypes } from './protocols';
import { migrateCanFd } from './protocols/migrateCanFd';

/**
 * Pending changes are the difference between the design as last committed and
 * the working copy. Nothing lists them by hand, so they cannot be wrong.
 *
 * Changes are between stored forms, where a device or a bus is referred to by
 * its permanent ID, so that a rename is one changed value. What is shown of
 * them has the names: see `shownOf`. They are changes of the records as they are kept: see core/instances/types.ts.
 */

/** Those of a design as it is kept, and `roles`, which commits from before format 4 have. */
export type Collection = Exclude<keyof Design, 'records'> | keyof InstanceDesign;

/** The changes to one record: a signal, a message's routing, one mapping. */
export interface ChangedItem {
  /** "signals/ICD-SIG-0611" */
  key: string;
  collection: Collection;
  /** Key in stored form: "ICD-DEV-0001|ICD-SIG-0611". */
  id: string;
  /** The same with names in it, to show: "ADC-1|ICD-SIG-0611". A device and a bus go by their permanent ID. */
  label: string;
  name: string;
  kind: 'added' | 'modified' | 'removed';
  /** The stored changes behind it. One can be behind two items, as a message that goes takes its routing with it. */
  changes: Change[];
  /** What is shown of them. */
  rows: ChangedRow[];
  /** ID of the signal that took the place of this one. Then the rows are what differs between the two: see replacedSignals.ts. */
  replacedBy?: string;
  /** Where the rows are of several records, what each of these has stored. */
  stored?: ChangedRow[];
}
/** One value, in the words people know. */
export interface ChangedRow {
  key: string;
  /** What is shown, by collection, record and field. */
  path: string[];
  field: string;
  nature: Nature;
  before?: unknown;
  after?: unknown;
  /** Of the stored changes behind it: see `changeId`. */
  ids: string[];
  /** Said for a shared record, in words that hold its values as well. */
  shared?: boolean;
  /** The path with names in place of the IDs that `path` has. */
  at?: string[];
}

const KIND: Record<Collection, string> = {
  signals: 'Signal', subsystems: 'Subsystem', messages: 'Message', devices: 'LRU', buses: 'Bus', realizations: 'Message on a bus', roles: 'Routing',
  mappings: 'Software mapping', discreteLinks: 'Discrete link', connectors: 'Connector', connectorTypes: 'Connector type', samplingMethods: 'Sampling method', deviceTypes: 'LRU type', busTypes: 'Bus type', requirementIds: 'Requirement IDs',
  definitions: 'Message definition', interfaces: 'LRU description', subscriptions: 'Receiver', sourceNeeds: 'Sources required', blocks: 'Block', blockTypes: 'Type of blocks', unplaced: 'Roles without a message',
};
/** A newer version may have recorded changes to a collection that has no name here. */
export const kindLabel = (c: Collection) => KIND[c] ?? c;
/** The collection that a path or its label begins with. */
export const collectionOf = (said: string | undefined): Collection | undefined => (said === undefined ? undefined : Object.hasOwn(KIND, said) ? (said as Collection) : (Object.keys(KIND) as Collection[]).find((k) => KIND[k] === said));
/** The ID to show beside the name of an item. A software mapping has none, only a key made of three others. */
export const shownId = (i: Pick<ChangedItem, 'collection' | 'label'>): string => (i.collection === 'mappings' ? '' : i.label);

/** A list by ID, of which the first record with an ID is the one it names. */
const byId = <T extends { id: string }>(xs: readonly T[], also: (x: T) => string | undefined = () => undefined): Map<string, T> => {
  const out = new Map<string, T>();
  for (const x of xs) for (const id of [x.id, also(x)]) if (id !== undefined && !out.has(id)) out.set(id, x);
  return out;
};
/** Made when it is first asked for. */
const later = <T,>(make: () => T): (() => T) => { let made: { it: T } | undefined; return () => (made ??= { it: make() }).it; };

/** What each record of a version of the design is called. Made once for a list of records, as each of them can be one of thousands. */
function callerOf(of: AnyDesign): (collection: Collection, id: string) => string | undefined {
  // A project with names is asked in names.
  const d: Design = isKept(of) ? designRead(of) : of;
  const own = isKept(of) ? of : d.records;
  const definitions = later(() => byId(own?.definitions ?? []));
  const interfaces = later(() => byId(own?.interfaces ?? []));
  const subscriptions = later(() => byId(own?.subscriptions ?? []));
  const signals = later(() => byId(d.signals));
  const messages = later(() => byId(d.messages));
  const buses = later(() => byId(d.buses));
  const devices = later(() => byId(d.devices, (x) => x.uid));
  const realizations = later(() => byId(d.realizations));
  /** In a version with names, or for a device that is gone, the ID stays as it is. */
  const deviceName = (id: string) => { const x = devices().get(id); return x ? x.name ?? x.id : id; };
  const busName = (ref: string) => buses().get(ref)?.name ?? ref;
  const named = later(() => { const times = new Map<string, number>(); for (const m of d.messages) times.set(m.name, (times.get(m.name) ?? 0) + 1); return times; });
  const needs = later(() => byId(d.sourceNeeds ?? []));
  const discretes = later(() => new Map(d.discreteLinks.flatMap((l) => l.discretes.map((x) => [x.id, x.name] as const))));
  /** "ADC-1.AirData_Status" where another message has the name, and its ID where nobody publishes it. */
  const messageName = (id: string) => {
    const name = messages().get(id)?.name;
    if (name === undefined || named().get(name)! < 2) return name;
    const by = Object.entries(d.roles[id] ?? {}).flatMap(([device, role]) => (role === 'P' ? [deviceName(device)] : []));
    return by.length ? `${by.join(' and ')}.${name}` : `${name} (${id})`;
  };
  return (collection, id) => {
    switch (collection) {
      case 'devices': { const x = devices().get(id); return x && (x.name ?? x.id); }
      case 'discreteLinks': return d.discreteLinks.some((l) => l.bus === id) ? busName(id) : undefined;
      case 'signals': return signals().get(id)?.name;
      case 'messages': return messageName(id);
      case 'roles': return messageName(id);
      case 'definitions': return definitions().get(id)?.revisions.at(-1)?.name;
      case 'interfaces': return interfaces().get(id)?.revisions.at(-1)?.name;
      case 'subscriptions': { const s = subscriptions().get(id); return s && `${messageName(s.messageId) ?? s.messageId} to ${deviceName(s.device)}`; }
      case 'sourceNeeds': { const n = needs().get(id); return n && `${signals().get(n.signalId)?.name ?? n.signalId} at ${deviceName(n.receiver)}`; }
      case 'subsystems': return d.subsystems.find((s) => s.id === id)?.name;
      case 'buses': return buses().get(id)?.name;
      case 'blocks': return d.blocks?.find((b) => b.id === id)?.name;
      case 'blockTypes': return d.blockTypes?.find((t) => t.id === id)?.name;
      case 'deviceTypes': return d.deviceTypes?.find((t) => t.id === id)?.name || undefined;
      case 'realizations': {
        const r = realizations().get(id);
        return r && `${messageName(r.messageId) ?? r.messageId} on ${busName(r.bus)}`;
      }
      case 'mappings': {
        const { device, signalId, source: subscription, frame, port } = partsOfVariable(id);
        const source = subscriptions().get(subscription ?? '')?.messageId;
        const from = messages().has(source ?? '') ? own?.messages.find((m) => m.id === source)?.publisher : undefined;
        return devices().has(device) ? `${signals().get(signalId)?.name ?? discretes().get(signalId) ?? signalId} in ${deviceName(device)}${from === undefined ? '' : `, from ${deviceName(from)}`}${frame === undefined ? '' : `, on ${pathName(d, { device, frameId: frame, port })}`}` : undefined;
      }
      case 'connectors': { const at = id.indexOf('|'); return devices().has(id.slice(0, at)) ? `${deviceName(id.slice(0, at))} ${id.slice(at + 1)}` : undefined; }
      default: return undefined;
    }
  };
}

const shownAs = new WeakMap<Change, Change>();
/** A change in the words people know: names for the IDs of devices and buses, on each side those of its own version. */
export const shownOf = (c: Change): Change => shownAs.get(c) ?? c;
function showWith(c: Change, was: Names, now: Names): void {
  const [collection, id, ...rest] = c.path;
  if (collection === 'requirementIds' && id === undefined) {
    const say = (v: unknown) => (v === undefined ? 'Numbered by the order of messages' : 'Made of permanent IDs');
    shownAs.set(c, { ...c, before: say(c.before), after: say(c.after) });
    return;
  }
  const path = [collection, ...(id === undefined ? [] : [id]), ...rest.map((x) => shownKey(now, 'devices', x))];
  shownAs.set(c, { ...c, path, ...(c.before === undefined ? {} : { before: shownValue(was, c.before) }), ...(c.after === undefined ? {} : { after: shownValue(now, c.after) }) });
}

/** `recorded` in a form from before format 4, the changes are shown as they were made then. */
export function groupChanges(before: AnyDesign, after: AnyDesign, changes: Change[], p?: Project, recorded = 4, also: InstanceDesign[] = []): ChangedItem[] {
  const [was, now] = [namesAcross(readDesign(before), readDesign(after), p), namesAcross(readDesign(after), readDesign(before), p)];
  const [nameAfter, nameBefore] = [callerOf(after), callerOf(before)];
  const out = new Map<string, ChangedItem>();
  const rows = recorded < 4 ? changes.map(asIs) : told(keptDesign(before), keptDesign(after), changes, also);
  for (const x of rows) {
    const { change: c, id } = x;
    const collection = x.collection as Collection;
    const key = id ? `${collection}/${id}` : collection;
    let item = out.get(key);
    if (!item) {
      item = {
        key, collection, id, label: collection === 'devices' ? id : shownKey(now, collection, id), name: x.name ?? ((id && (nameAfter(collection, id) ?? nameBefore(collection, id))) || id || (collection === 'requirementIds' ? 'How requirement IDs are made' : `All ${kindLabel(collection).toLowerCase()} records`)),
        kind: x.whole && c.before === undefined ? 'added' : x.whole && c.after === undefined ? 'removed' : 'modified', changes: [], rows: [],
      };
      out.set(key, item);
    }
    showWith(c, was, now);
    const { path, before: had, after: has } = shownOf(c);
    item.rows.push({ key: `${item.rows.length}/${changeId(c)}`, path, field: x.field ?? fieldOf(c), nature: natureOf(c), ...(had === undefined ? {} : { before: had }), ...(has === undefined ? {} : { after: has }), ids: x.from.map(changeId), ...(x.shared ? { shared: true } : {}), ...(x.at ? { at: x.at } : {}) });
    for (const f of x.from) if (!item.changes.includes(f)) { item.changes.push(f); showWith(f, was, now); }
  }
  return [...out.values()];
}
/** How many values differ, as they are shown. */
export const countRows = (items: ChangedItem[]): number => items.reduce((n, i) => n + i.rows.length, 0);

/**
 * Only of what is known here. The committed design may hold more, from a newer
 * version; the working copy never does, and that is not a removal.
 */
export const pendingChanges = (p: Project): Change[] => { const s = keptToShow(p); return diff(knownHere(s.committed), designOfStored(s)); };
export const pendingItems = (p: Project): ChangedItem[] => { const s = keptToShow(p); return groupChanges(s.committed, designOfStored(s), pendingChanges(p), stored(p)); };
/** In one order, which is that of the changes. A committed design can hold more than is known here, from a newer version. */
const knownHere = (d: InstanceDesign): InstanceDesign => { const had = ordered.get(d) ?? (Object.fromEntries(INSTANCE_KEYS.flatMap((k) => (d[k] === undefined ? [] : [[k, d[k]]]))) as unknown as InstanceDesign); ordered.set(d, had); return had; };
const ordered = new WeakMap<InstanceDesign, InstanceDesign>();

/** Field path within the record: "frames › ICD-PHY-0301-F1 › rateHz". */
export const fieldOf = (c: Change) => { const { path } = shownOf(c); return channelField(path) ?? (inRevision(path).join(' › ') || 'Whole record'); };

/** Within the first revision of a definition the revision goes without saying, as does the encoding that a frame belongs to. */
function inRevision(path: string[]): string[] {
  const [collection, , list, revision, ...rest] = path;
  if ((collection !== 'definitions' && collection !== 'interfaces') || list !== 'revisions' || revision === undefined) return path.slice(2);
  const [encodings, , frames, ...frame] = rest;
  const inside = encodings === 'encodings' && frames === 'frames' && frame.length ? ['frames', ...frame] : rest;
  const label = /-R(\d+)$/.exec(revision)?.[1];
  return label === '1' ? inside : [`revision ${label ?? revision}`, ...inside];
}

/** A figure of an analog channel, by the end it belongs to: "ICD-PHY-0308-A1 · DCU · converter.bits". */
function channelField([collection, , list, id, ...rest]: string[]): string | undefined {
  if (collection !== 'realizations' || list !== 'channels' || !id) return undefined;
  const [end, field] = rest[0] === 'receivers' && rest[1] ? [rest[1], rest.slice(2)] : rest[0] === 'source' ? ['source', rest.slice(1)] : ['', rest];
  return [id, end, field.join('.')].filter(Boolean).join(' · ');
}

/** A clash between two people's edits, in the words people know. */
export function shownConflict(p: Project, c: Conflict): Conflict {
  const [kind, record] = c.path;
  if (record !== undefined && (INSTANCE_KEYS as readonly string[]).includes(kind)) {
    // Both edits as changes of what they were made on. Its rows say them in the words of the Changes screen.
    const d = designOfStored(keptToShow(p));
    const old = applyChanges(d, [{ path: c.path, after: c.base }]);
    const said = (after: unknown) => {
      const change: Change = { path: c.path, ...(c.base === undefined ? {} : { before: c.base }), ...(after === undefined ? {} : { after }) };
      const [item] = groupChanges(old, applyChanges(d, [change]), [change], p);
      return item?.rows.length === 1 ? { item, row: item.rows[0] } : undefined;
    };
    const [local, disk] = [said(c.local), said(c.disk)];
    const one = local ?? disk;
    // One LRU reads a source once: two people chose it for different inputs.
    if (local && disk && kind === 'subscriptions' && local.item.name !== disk.item.name) return { path: [kindLabel(kind), showValue(local.row.after ?? disk.row.after), 'need'], base: undefined, local: local.item.name, disk: disk.item.name };
    if (local && disk && one?.row.shared && local.row.after !== disk.row.after) return { path: [kindLabel(one.item.collection), one.item.name, one.row.field], base: one.row.before, local: local.row.after, disk: disk.row.after };
    // Every part on the way to the value has a name there, and no ID.
    if (one && isSoftware(c)) return { path: [kindLabel(one.item.collection), one.item.name, one.row.field], base: one.row.before, local: local ? local.row.after : one.row.before, disk: disk ? disk.row.after : one.row.before };
    if (one && one.item.collection !== kind) return { path: one.row.path, base: one.row.before, local: local ? local.row.after : one.row.before, disk: disk ? disk.row.after : one.row.before };
  }
  // The variable of one source, given by both: what differs is enough.
  if (kind === 'mappings' && c.path.length === 2 && partsOfVariable(record).source !== undefined && c.local && c.disk) {
    const [a, b] = [c.local, c.disk] as Record<string, unknown>[];
    const differ = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => showValue(a[k]) !== showValue(b[k]));
    if (differ.length === 1) return { path: [kindLabel(kind), callerOf(keptDesign(p))(kind, record) ?? record, differ[0]], base: (c.base as Record<string, unknown> | undefined)?.[differ[0]], local: a[differ[0]], disk: b[differ[0]] };
  }
  const names = namesOf(p, stored(p));
  const [collection, id, ...rest] = c.path;
  const say = (v: unknown) => shownValue(names, v);
  const called = id === undefined ? [] : [(collection === 'mappings' ? callerOf(keptDesign(p))(collection, id) : undefined) ?? shownKey(names, collection, id)];
  return { path: [collection, ...called, ...rest.map((x) => shownKey(names, 'devices', x))], base: say(c.base), local: say(c.local), disk: say(c.disk) };
}

/** A clash with what is shown of it. One choice can be about several values, as of a revision that one side released. */
export type ShownConflict = Conflict & { said: Conflict[]; /** What each answer does, where one of the two removed it. */ answers?: Record<'why' | 'local' | 'disk', string> };
export function withWords(base: Project, c: Conflict, others: Project[]): ShownConflict {
  const shown = wordsOf(base, c, others);
  if (!c.whole) return shown;
  const say = inWords([base, ...others].map((p) => designOfStored(keptToShow(p))));
  const { why, local, disk } = answersOf(c);
  return { ...shown, answers: { why: say(why), local: say(local), disk: say(disk) } };
}
function wordsOf(base: Project, c: Conflict, others: Project[]): ShownConflict {
  const { path } = c;
  const early = path[0] === 'committed' && path.length > 2;
  const [kind, record] = early ? path.slice(1) : path;
  // A choice about several records is only told as a whole.
  const whole = c.also ? { path, base: c.base, local: c.local, disk: c.disk } : shownConflict(base, c);
  const plain = { ...c, said: [{ ...whole, path: [['definitions', 'interfaces', 'subscriptions'].includes(whole.path[0]) ? kindLabel(whole.path[0] as Collection) : whole.path[0], ...whole.path.slice(1)] }] };
  const integration = INTEGRATION_KEYS.find((k) => k === kind);
  if (integration && record !== undefined) {
    const name = recordName([base, ...others], integration, record);
    const said = { ...whole, path: [KIND_WORD[integration], name, ...whole.path.slice(2)] };
    const inWords = (x: unknown) => (x && listSaid(x as SymbolList));
    return { ...plain, said: [integration === 'symbolLists' ? { ...said, base: inWords(c.base), local: inWords(c.local), disk: inWords(c.disk) } : said] };
  }
  if (record === undefined || !(INSTANCE_KEYS as readonly string[]).includes(kind)) return plain;
  const s = keptToShow(base);
  const d = early ? knownHere(s.committed) : designOfStored(s);
  const also = others.map((p) => designOfStored(keptToShow(p)));
  const parts = [c, ...(c.also ?? [])].map((x) => ({ ...x, path: early ? x.path.slice(1) : x.path }));
  type Row = { path: string[]; before: unknown; after: unknown };
  const rows = (side: 'local' | 'disk') => {
    // A variable that got its path is told as that, at the key that both sides know.
    const gotPath = (x: Conflict) => x.path[0] === 'mappings' && x.path.length === 2 && x.base !== undefined && x[side] !== undefined && keyOf('mappings', x.base) !== keyOf('mappings', x[side]);
    const made = parts.flatMap((x): Change[] => (gotPath(x) ? [{ path: x.path, before: x.base, after: x[side] }] : diff(x.base, x[side], x.path)));
    const out = new Map<string, Row>();
    for (const i of groupChanges(d, applyChanges(d, made), made, base, 4, also)) for (const r of i.rows) {
      // The variable for a signal is one row, whichever source each of the two has it from.
      const plainName = c.also && i.collection === 'mappings' ? i.name.replace(/(, from [^,]*)?(, on .*)?$/, '') : i.name;
      const key = (name: string) => `${kind === 'subscriptions' ? `${i.collection}/${name}` : i.key}/${r.field === 'Whole record' && i.collection === 'mappings' ? 'variable' : r.field}`;
      const name = out.has(key(plainName)) ? i.name : plainName;
      out.set(key(name), { path: [kindLabel(i.collection), name, r.field === 'Whole record' && c.also && i.collection === 'mappings' ? 'variable' : r.field], before: r.before, after: r.after });
    }
    return out;
  };
  const [local, disk] = [rows('local'), rows('disk')];
  // Where one side took it out, what the other changed in it says more than the record as a whole.
  const alone = !c.also || c.whole;
  const [gone, kept] = alone && c.local === undefined ? [local, disk] : alone && c.disk === undefined ? [disk, local] : [undefined, undefined];
  const keys = [...new Set(kept?.size ? kept.keys() : [...local.keys(), ...disk.keys()])];
  if (keys.length < 2 && !gone && whole.path[0] !== kind) return plain;
  // A variable that comes or goes with its source is told by its name.
  const short = (x: unknown) => (c.also && typeof x === 'object' && x !== null && 'variable' in x ? String(x.variable) : x);
  const said = keys.map((k): Conflict => {
    const [l, o] = [local.get(k), disk.get(k)];
    const { path: name, before } = (l ?? o)!;
    return { path: early ? ['Committed', ...name] : name, base: short(before), local: short(l ? l.after : local === gone ? undefined : before), disk: short(o ? o.after : disk === gone ? undefined : before) };
    // Both wrote down the same source for a variable: there is nothing to choose in it.
  }).filter((x) => !c.also || x.base !== undefined || x.local !== undefined || x.disk !== undefined);
  return said.length ? { ...c, said } : plain;
}

export function showValue(v: unknown): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v === '' ? '(blank)' : v;
  if (typeof v !== 'object' || v === null) return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.join(', ') || '(empty)';
  return JSON.stringify(v, null, 1);
}

/** Problems a version of the design has in itself: dangling references, retired signals still in a message, and fields that collide. By what makes each the same problem in another version, in words. */
const problemsOf = (of: InstanceDesign, names: Names, inWords: (id: string) => string): Map<string, string> => new Map([
  ...referencesOf(of, 'dangling').map((x) => [x.key, nowhere(x, isSoftware({ path: x.record }) ? inWords : (id) => String(shownValue(names, id)))] as const),
  ...[...problemsIn(namedDesign(designRead(of), names)), ...apartProblems(of)].map((x) => [x, x] as const),
]);
/** Records that say something only together, where no reference between them leads nowhere. */
function apartProblems(d: InstanceDesign): string[] {
  const revisions = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const messages = new Map(d.messages.map((m) => [m.id, m]).reverse() as [string, InstanceDesign['messages'][number]][]);
  const used = new Set(d.messages.map((m) => m.definition));
  const list = (xs: (string | undefined)[]) => xs.join(' ');
  return [
    ...d.definitions.filter((x) => x.revisions.every((r) => r.state === 'working' && !used.has(r.id))).map((x) => `${x.id}: No message uses this definition.`),
    ...d.realizations.flatMap((r) => {
      if (r.encodingId === undefined) return r.frames.some((f) => f.of !== undefined) ? [`${r.id}: It does not say in which encoding it is sent.`] : [];
      const encoding = revisions.get(messages.get(r.messageId)?.definition ?? '')?.encodings.find((e) => e.id === r.encodingId);
      return !encoding || list(encoding.frames.map((f) => f.id)) === list(r.frames.map((f) => f.of)) ? [] : [`${r.id}: Its frames are not those of its definition.`];
    }),
  ];
}
const problemsIn = (d: Design): Set<string> => withBusTypes(d.busTypes, () => new Set([
  ...referenceProblems(d, false).map((x) => `${x.item}: ${x.text}`),
  ...retiredInUse(d).map((x) => `${x.message.id}: Holds ${x.signal.name} (${x.signal.id}), which is retired.`),
  ...d.realizations.flatMap((r) => r.frames.flatMap((f) => {
    const bus = d.buses.find((b) => b.name === r.bus);
    return [...(f.layout ? overlaps(f.layout).map(([a, b]) => `${f.id}: ${a.name} and ${b.name} overlap.`) : []), ...(bus ? boundsProblems(bus, f).map((t) => `${f.id}: ${t}`) : [])];
  })),
]));

export interface Coupling {
  /** Changes that have to go with the selected ones. */
  extra: string[];
  /** What would be broken without them. */
  reasons: string[];
}

/** The version that results from committing (or discarding) some of the pending changes. */
function outcome(shown: Project, ids: ReadonlySet<string>, how: 'commit' | 'discard'): InstanceDesign {
  const p = keptToShow(shown);
  const working = designOfStored(p);
  const all = pendingChanges(shown);
  const chosen = all.filter((c) => ids.has(changeId(c)));
  if (how === 'commit') return blocksInOrder(applyChanges(p.committed, chosen, working));
  // Discarding a change leaves the committed version plus the changes that were kept.
  return blocksInOrder(applyChanges(knownHere(p.committed), all.filter((c) => !ids.has(changeId(c))), working));
}

/** Finds which other pending changes the selected ones cannot be separated from. */
export function coupled(p: Project, selected: string[], how: 'commit' | 'discard'): Coupling {
  const s = stored(p);
  // Every version in the same names, so that a rename is not taken for a new problem.
  const names = namesOf(s, s);
  const say = inWords([designOfStored(keptToShow(p)), keptToShow(p).committed]);
  const allowed = new Set([keptToShow(p).committed, designOfStored(keptToShow(p))].flatMap((d) => [...problemsOf(d, names, say).keys()]));
  const broken = (ids: ReadonlySet<string>) => {
    const result = outcome(p, ids, how);
    return { texts: [...problemsOf(result, names, say)].flatMap(([key, text]) => (allowed.has(key) ? [] : [text])), lost: () => referencesOf(result, 'dangling').filter((x) => !allowed.has(x.key)) };
  };
  const ids = new Set(selected);
  let left = broken(ids);
  const reasons = [...new Set(left.texts)];
  const others = pendingItems(p).map((i) => ({ all: i.changes.map(changeId), changes: i.changes, says: JSON.stringify(i.changes) })).filter((x) => x.all.some((id) => !ids.has(id)));
  const add = (xs: string[][]) => { xs.flat().forEach((id) => ids.add(id)); left = broken(ids); };
  const open = () => others.map((x) => ({ ...x, x: x.all.filter((id) => !ids.has(id)) })).filter((x) => x.x.length);
  // A reference says itself what has to go with it: to discard, the record it stands in, and to commit, the one it leads to.
  for (let next = [selected]; next.length && left.texts.length;) {
    const lost = left.lost();
    const [records, targets] = [new Set(lost.map((x) => x.record.join('/'))), new Set(lost.map((x) => x.id))];
    next = open().filter((i) => i.changes.some((c) => (how === 'discard' ? records.has(c.path.slice(0, 2).join('/')) : c.path.some((x) => targets.has(x)) || [...targets].some((id) => JSON.stringify(c.after ?? '').includes(`"id":${JSON.stringify(id)}`))))).map((i) => i.x);
    if (next.length) add(next);
  }
  const taken: string[][] = [];
  while (left.texts.length) {
    // The record whose changes mend most, taken whole. One that a problem names is tried first, as trying all takes long.
    const best = (from: ReturnType<typeof open>) => from.map(({ x }) => ({ x, left: broken(new Set([...ids, ...x])) })).sort((a, b) => a.left.texts.length - b.left.texts.length)[0];
    const about = [...left.lost().flatMap((x) => [x.id, x.record[1]]), ...left.texts.flatMap((x) => x.match(/ICD-[A-Z]+-\d+/g) ?? [])].map((x) => JSON.stringify(x).slice(1, -1));
    const near = best(open().filter((x) => about.some((id) => x.says.includes(id))));
    const next = near && near.left.texts.length < left.texts.length ? near : best(open());
    if (!next) break;
    next.x.forEach((id) => ids.add(id));
    taken.push(next.x);
    left = next.left;
  }
  // One taken early, before it could mend anything, may not be needed after all. Nobody is to give up more than that.
  if (!left.texts.length && taken.length > 1) for (const x of taken) {
    const without = new Set([...ids].filter((id) => !x.includes(id)));
    if (!broken(without).texts.length) x.forEach((id) => ids.delete(id));
  }
  return { extra: [...ids].filter((id) => !selected.includes(id)), reasons };
}

/**
 * Whether some of the pending changes can be committed or discarded by themselves without a reference that leads nowhere
 * and did not before. `coupled` says what has to go with them; this is the last look, whoever asks for it.
 */
const standsAlone = (p: Project, result: InstanceDesign): boolean => !newlyDangling(result, keptToShow(p).committed, designOfStored(keptToShow(p))).length;

export interface CommitInfo {
  message: string;
  author: string;
  /** ISO date and time. */
  date: string;
  request?: string;
}

/** Moves the selected changes into the committed design and records them. Gives the same project when they cannot go by themselves: see `coupled`. */
export function commitChanges(p: Project, ids: string[], info: CommitInfo): Project {
  const chosen = new Set(ids);
  const changes = pendingChanges(p).filter((c) => chosen.has(changeId(c)));
  if (!changes.length || !info.message.trim() || !info.author.trim()) return p;
  const request = info.request?.trim();
  const made = { format: FORM, parents: heads(p.history), message: info.message.trim(), author: info.author.trim(), date: info.date, ...(request ? { request } : {}), changes };
  const committed = outcome(p, chosen, 'commit');
  if (!standsAlone(p, committed)) return p;
  const revision: Revision = { rev: nextRevision(p.history), id: newIdentity(made), ...made, design: designSum(committed) };
  return { ...p, committed: designRead(committed), history: [revision, ...p.history], commitDraft: '' };
}

/** Puts the selected values back to what was last committed. Gives the same project when they cannot go by themselves: see `coupled`. */
export function discardChanges(p: Project, ids: string[]): Project {
  const design = outcome(p, new Set(ids), 'discard');
  if (!standsAlone(p, design)) return p;
  return keepRemoved(p, withDesign(p, design));
}

/**
 * The committed design, in stored form, as it was at a revision, by ID or by a label only one
 * has: with what it was made on, and without what was committed beside it on another Git
 * branch. Undefined when a later revision did not record its changes.
 */
export function designAt(p: Project, ref: string): Design | undefined {
  const at = findRevision(p.history, ref);
  const d = at < 0 ? undefined : rewindTo({ ...keptToShow(p), history: p.history }, at)?.design;
  return d && designRead(d);
}

/** Everything a device or bus was ever called, by its ID. */
export function everCalled(p: Project): Map<string, Set<string>> {
  const s = stored(p);
  const out = new Map<string, Set<string>>();
  const add = (id: string, name: unknown) => { if (typeof name === 'string') out.set(id, (out.get(id) ?? new Set()).add(name)); };
  for (const [name, id] of [...Object.entries(s.oldNames?.devices ?? {}), ...Object.entries(s.oldNames?.buses ?? {})]) add(id, name);
  for (const d of [s, s.committed]) for (const x of [...d.devices, ...d.buses]) add(x.id, x.name);
  for (const h of p.history) for (const c of h.changes ?? []) {
    if (c.path[0] !== 'devices' && c.path[0] !== 'buses') continue;
    for (const v of [c.before, c.after]) add(c.path[1] ?? '', c.path[2] === 'name' ? v : (v as { name?: unknown } | undefined)?.name);
  }
  return out;
}

type OfNeed = Pick<SourceNeed, 'signalId' | 'receiver'>;
/**
 * The signal and the LRU of each need for sources that there is or was, by its ID, so that they are known when it is gone. The
 * records say it: the commit that brought a need, or took it out, holds the whole of it. An ID is only read where none does.
 */
function needsEver(history: Revision[], ...designs: Pick<InstanceDesign, 'sourceNeeds'>[]): (id: string) => OfNeed | undefined {
  const known = new Map<string, OfNeed>();
  for (const h of history) for (const c of h.changes ?? []) if (c.path[0] === 'sourceNeeds' && c.path.length === 2) known.set(c.path[1], (c.after ?? c.before) as OfNeed);
  for (const d of designs) for (const n of d.sourceNeeds ?? []) known.set(n.id, n);
  return (id) => {
    const m = known.has(id) ? null : /^ICD-SRC-(\w+)-(\w+)$/.exec(id);
    return m ? { signalId: `ICD-SIG-${m[1]}`, receiver: `ICD-DEV-${m[2]}` } : known.get(id);
  };
}

/** Revisions that touched a record, newest first. Matches its ID or key, or a name containing the text, also one it no longer has. */
export function historyOf(p: Project, query: string): Revision[] {
  const q = query.trim().toLowerCase();
  if (!q) return p.history;
  const names = everCalled(p);
  const known = stored(p).oldNames?.devices ?? {};
  const s = keptToShow(p);
  const [nameNow, nameThen] = [callerOf(designOfStored(s)), callerOf(s.committed)];
  const also = messagesBehind(designOfStored(s), s.committed);
  const needs = needsEver(p.history, s.committed, s);
  return p.history.filter((h) => h.changes?.some((c) => {
    const [collection, id = ''] = c.path;
    const value = (c.after ?? c.before) as { name?: unknown } | undefined;
    const need = collection === 'sourceNeeds' ? needs(id) : undefined;
    const name = nameNow(collection as Collection, id) ?? nameThen(collection as Collection, id) ?? (typeof value?.name === 'string' ? value.name : '');
    const first = collection === 'devices' ? id : collection === 'mappings' || collection === 'connectors' ? id.slice(0, id.indexOf('|')) : collection === 'buses' || collection === 'discreteLinks' ? id : need?.receiver;
    // A commit from before devices had IDs goes by what the device was called then.
    const own = first === undefined ? undefined : !h.format && collection !== 'buses' && Object.hasOwn(known, first) ? known[first] : first;
    const signal = need?.signalId;
    return [id, name, ...(signal === undefined ? [] : [signal, nameNow('signals', signal) ?? nameThen('signals', signal) ?? '']), ...also(collection, id, value), ...(own === undefined ? [] : [own, ...(names.get(own) ?? [])])].some((x) => x.toLowerCase().includes(q));
  }));
}

/** The messages that a record says something about, so that whoever looks for one finds the changes of its definition and its receivers. */
function messagesBehind(...designs: InstanceDesign[]): (collection: string, id: string, value: unknown) => string[] {
  const of = new Map<string, Set<string>>();
  const heard = new Map<string, string>();
  for (const d of designs) {
    const owner = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, x.id] as const)));
    for (const m of d.messages) { const x = owner.get(m.definition); if (x !== undefined) of.set(x, (of.get(x) ?? new Set()).add(m.id)); }
    for (const s of d.subscriptions) heard.set(s.id, s.messageId);
  }
  return (collection, id, value) => {
    const said = (value as { messageId?: unknown } | undefined)?.messageId;
    // The definition of a message that is gone had its number.
    if (collection === 'definitions') return [...(of.get(id) ?? [id.replace('ICD-DEF-', 'ICD-MSG-')])];
    if (collection === 'subscriptions') return [typeof said === 'string' ? said : heard.get(id) ?? ''];
    return [];
  };
}

/** Items found by ID or name, removed ones included, with who last saved each. */
export function markedItems(shown: Project, savedAs: Project, query: string): { key: string; collection: Collection; name: string; standing: Standing }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const [p, saved] = [keptToShow(shown), keptToShow(savedAs)];
  const names = namesFor(shown);
  const [nameNow, nameThen] = [callerOf(designOfStored(p)), callerOf(p.committed)];
  const standing = standingsIn(shown, savedAs);
  const ids = INSTANCE_KEYS.flatMap((c): [Collection, string][] => {
    const held: unknown = p[c];
    return Array.isArray(held) ? held.flatMap((x) => { const k = keyOf(c, x); return k === undefined ? [] : [[c, k] as [Collection, string]]; }) : Object.keys(held ?? {}).map((k) => [c, k]);
  });
  const gone = Object.entries(saved.lastChanged ?? {}).filter(([k, m]) => m.content === undefined && k.includes('/')).map(([k]): [Collection, string] => [k.slice(0, k.indexOf('/')) as Collection, k.slice(k.indexOf('/') + 1)]).filter(([c]) => c in KIND);
  const all = new Map([...ids, ...gone].map(([c, id]) => [`${c}/${id}`, [c, id] as const]));
  return [...all].map(([key, [collection, id]]) => ({ key, collection, id, name: nameNow(collection, id) ?? nameThen(collection, id) ?? shownKey(names, collection, id) }))
    .filter((x) => x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q))
    .map(({ id, ...x }) => ({ ...x, standing: standing([x.collection, id]) }));
}

export function compareDesigns(before: AnyDesign, after: AnyDesign): ChangedItem[] {
  // Either side may be a whole project; only its design is compared. A design by itself is in stored form.
  // A baseline is kept as it was released, so its buses are read as those of an older folder are.
  const [a, b] = [before, after].map((d) => { const x = knownHere(keptDesign(d)); const buses = x.buses.map(migrateCanFd); return buses.every((b, i) => b === x.buses[i]) ? x : { ...x, buses }; });
  return groupChanges(a, b, diff(a, b), 'committed' in after ? stored(after as Project) : undefined);
}

export type Nature = 'Added or removed' | 'Routing' | 'Encoding' | 'Rate and timing' | 'Software' | 'Hardware' | 'Definition' | 'Documentation';

const DOCUMENTATION = new Set(['description', 'title', 'rateNote', 'note', 'detail', 'color', 'summary', 'tickNote', 'colLeft', 'colRight', 'diagram', 'request']);
const TIMING = new Set(['rateHz', 'latencyMs', 'endToEndMs', 'onChange', 'bandwidthHz', 'maxRate', 'sampling', 'jitterMs', 'priority', 'bitRate', 'loadLimitPct', 'settings']);

/** Delay terms and rates of an analog channel. Whatever else it holds decides what a voltage or a code means. */
const ANALOG_TIMING = new Set(['updateRateHz', 'sampleRateHz', 'transferMs', 'convertMs', 'settleMs', 'responseMs', 'muxMs', 'acquireMs', 'delayMs', 'trigger', 'channelsInScan']);
function analogNature(rest: string[]): Nature {
  if (rest.includes('pins') || rest.includes('port')) return 'Hardware';
  if (rest.some((x) => x === 'description' || x === 'ref')) return 'Documentation';
  return rest.some((x) => ANALOG_TIMING.has(x)) ? 'Rate and timing' : 'Encoding';
}

/** Where a value of a definition was before format 4: in the message, or in what it is sent on. */
function asRead(path: string[]): string[] {
  const [collection, id, list, , ...rest] = path;
  if (collection === 'subscriptions' || collection === 'unplaced' || (collection === 'messages' && ['publisher', 'publishersToSettle', 'output'].includes(list))) return ['roles', id];
  if (collection !== 'definitions' || list !== 'revisions') return path;
  return rest[0] === 'encodings' ? ['realizations', id, ...rest.slice(2)] : ['messages', id, ...rest];
}

/** What kind of change this is, which decides who has to act on it. */
export function natureOf(c: Change): Nature {
  const [collection, , ...rest] = asRead(c.path);
  if (collection === 'realizations' && rest[0] === 'channels') return rest.length < 3 ? 'Added or removed' : rest[2] === 'receivers' && rest.length < 5 ? 'Added or removed' : analogNature(rest);
  const field = rest.find((x) => DOCUMENTATION.has(x) || TIMING.has(x));
  // A whole part, such as a port: blocks hold no other lists of records.
  if (isSoftware(c) && /^ICD-/.test(c.path.at(-1)!) && (c.before === undefined) !== (c.after === undefined)) return 'Added or removed';
  if (isSoftware(c) && !field) return 'Software';
  if (field && DOCUMENTATION.has(field)) return 'Documentation';
  if (collection === 'roles') return 'Routing';
  if (collection === 'requirementIds') return 'Definition';
  if (collection === 'mappings') return 'Software';
  if (collection === 'connectors' || collection === 'connectorTypes' || collection === 'discreteLinks') return 'Hardware';
  if (collection === 'samplingMethods' || (collection === 'busTypes' && rest.length)) return 'Rate and timing';
  // A frame that comes or goes is a word on the bus, not a change to how one is encoded.
  if (rest.length === 0 || (collection === 'realizations' && rest.length === 2 && rest[0] === 'frames')) return 'Added or removed';
  if (field) return 'Rate and timing';
  switch (collection) {
    case 'signals': return rest[0] === 'retiredBy' || rest[0] === 'replaces' ? 'Added or removed' : rest[0] === 'name' || rest[0] === 'requirements' ? 'Definition' : 'Encoding';
    case 'messages': return rest[0] === 'signalIds' ? 'Routing' : 'Definition';
    case 'realizations': return rest[0] === 'bus' || rest[0] === 'messageId' ? 'Routing' : 'Encoding';
    case 'devices': return rest[0] === 'ports' ? 'Routing' : 'Definition';
    default: return 'Definition';
  }
}

export { nextRevision, valueAt };
