import { CODE } from './stored/requirementCodes';
import type { AnalogChannel, Design, FieldChange, Frame, Project } from './model/types';
import { snapshotRead } from './stored/records';
import { newIdFor, type RecordKind } from './instances/present';
import type { NewId } from './instances/types';
import { NUMBERS, type Numbers } from './newNumbers';
import { INTEGRATION_KEYS } from './bindings/data';
import { withoutLostLinks } from './blocks/bindings';
import { namesOfSoftware } from './blocks/words';

/**
 * The one place that gives out record IDs, with a number from newNumbers.ts. An ID that went into a released
 * baseline, a commit, a requirements database or someone's code must not come
 * back later meaning something else, so a new one is chosen against every ID
 * this project is known to have had, and not only against what exists now.
 *
 * Whatever takes records out of a project passes the result through
 * `keepRemoved`: a record that was never committed leaves no other trace.
 */

/** The kinds of record whose IDs are numbered by the tool, and how those IDs begin. */
const PREFIX = { devices: 'ICD-DEV-', signals: 'ICD-SIG-', messages: 'ICD-MSG-', buses: 'ICD-BUS-', realizations: 'ICD-PHY-', deviceTypes: 'ICD-LRU-', definitions: 'ICD-DEF-', interfaces: 'ICD-IFC-' } as const;
export type NumberedKind = keyof typeof PREFIX;
const KINDS = Object.keys(PREFIX) as NumberedKind[];
const isNumbered = (collection: string): collection is NumberedKind => (KINDS as string[]).includes(collection);

/** The IDs held by a record, a list of them, or a value inside one: its own, and those of its frames and analog channels. */
const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((x) => {
    const r = x as { id?: string; uid?: string; frames?: Pick<Frame, 'id'>[]; channels?: Pick<AnalogChannel, 'id'>[] } | undefined;
    return r?.id ? [r.uid ?? r.id, ...[...(r.frames ?? []), ...(r.channels ?? [])].map((x) => x.id)] : [];
  });

/** The ID of a definition, an interface or a part of one, as a value. */
const PART = /(?<=")ICD-(?:DEF|IFC)-[\w.-]+(?=")/g;
const partsIn = (value: unknown): string[] => [...JSON.stringify(value ?? null).matchAll(PART)].map((m) => m[0]);
const partsOf = new WeakMap<object, string[]>();
/** The IDs of a definition or an interface, with those of its revisions and their parts. */
const sharedIds = (x: object): string[] => { const had = partsOf.get(x) ?? partsIn(x); partsOf.set(x, had); return had; };

/** The ID of a block, a type of blocks or a part of either. */
const SOFTWARE = /ICD-(?:BLK|BTY)-\d+(?:-[A-Z]\d+)*(?![\w-])/g;
const softwareIn = (value: unknown): string[] => [...(JSON.stringify(value) ?? '').matchAll(SOFTWARE)].map((m) => m[0]);

const recordIds = (d: Partial<Design>): string[] => [
  ...namesOfSoftware(d).keys(),
  ...KINDS.flatMap((k) => (k === 'definitions' || k === 'interfaces' ? [] : idsOf(d[k] ?? []))),
  ...[...(d.records?.definitions ?? []), ...(d.records?.interfaces ?? [])].flatMap(sharedIds),
];

/** IDs that other records refer to. The record itself may be gone, and a new one must not take over what still points at it. */
const referredIds = (d: Partial<Design>): string[] => [
  ...(d.signals ?? []).flatMap((s) => [s.retiredBy, s.replaces]),
  ...(d.messages ?? []).flatMap((m) => m.signalIds),
  ...(d.realizations ?? []).flatMap((r) => [r.messageId, ...r.frames.flatMap((f) => [...(f.signalIds ?? []), ...(f.layout?.fields ?? []).map((x) => x.signalId)]), ...(r.channels ?? []).map((c) => c.signalId)]),
  ...Object.keys(d.roles ?? {}),
  ...(d.mappings ?? []).map((m) => m.signalId ?? m.discreteId),
  ...(d.devices ?? []).map((x) => x.typeId),
  ...(d.sourceNeeds ?? []).map((n) => n.signalId),
  ...(d.blocks ?? []).flatMap((b) => b.ports.flatMap((x) => (x.icd ?? []).flatMap((y) => [y.signal, y.message]))),
  ...softwareIn([d.blocks, d.blockTypes]),
].filter((x): x is string => !!x);

function changedIds({ path, before, after }: FieldChange): string[] {
  const [collection, record, part, piece] = path;
  // A path names every part on the way, and the values the rest.
  if (collection === 'blocks' || collection === 'blockTypes') return softwareIn([path, before, after]);
  if (!isNumbered(collection)) return [];
  // The path names what holds the value: a definition, a revision, an encoding or a frame. The values hold the rest.
  if (collection === 'definitions' || collection === 'interfaces') return [...path.filter((x) => x.startsWith(PREFIX[collection])), ...partsIn(before), ...partsIn(after)];
  // A path names the record, and below "frames" or "channels" the piece. The values hold the rest, down to a whole record or piece.
  const inPieces = collection === 'realizations' && (part === 'frames' || part === 'channels');
  const whole = path.length <= 2 || (inPieces && path.length <= 4);
  return [record, inPieces ? piece : undefined, ...(whole ? [...idsOf(before), ...idsOf(after)] : [])].filter((x): x is string => !!x);
}

/** The IDs of the records in a project now. */
export const presentIds = (p: Project): Set<string> => new Set([...recordIds(p), ...INTEGRATION_KEYS.flatMap((k) => (p[k] ?? []).map((x) => x.id)), ...p.discreteLinks.flatMap((x) => x.discretes.map((y) => y.id))]);

/** Every record, frame and channel ID this project has ever given out, as far as it can tell. */
export function usedIds(p: Project): Set<string> {
  const designs: Partial<Design>[] = [p, p.committed, ...p.baselines.flatMap((b) => snapshotRead(b) ?? [])];
  return new Set([
    ...designs.flatMap((d) => [...recordIds(d), ...referredIds(d)]),
    ...p.history.flatMap((h) => h.changes ?? []).flatMap(changedIds),
    // Removed before it was ever committed: nothing else remembers it.
    // The entries with the code of a device or bus that is gone are no IDs.
    ...Object.keys(p.removedIds ?? {}).filter((id) => !id.startsWith(CODE)),
    ...Object.values(p.oldNames?.devices ?? {}), ...Object.values(p.oldNames?.buses ?? {}),
    // A reference by ID to a device or a bus that is gone.
    ...[...JSON.stringify([p.roles, p.devices, p.buses, p.realizations, p.mappings, p.connectors, p.discreteLinks, p.sourceNeeds, p.blocks, p.committed]).matchAll(/ICD-(?:DEV|BUS)-\d+/g)].map((m) => m[0]),
  ]);
}

/** Gives out new IDs for one kind of record, one after the other. For several records made in one edit. */
export const idSource = (p: Project, kind: NumberedKind, from = NUMBERS): (() => string) => from.source(PREFIX[kind], usedIds(p));

const KIND_OF: Record<RecordKind, NumberedKind> = { signal: 'signals', device: 'devices', deviceType: 'deviceTypes', message: 'messages', realization: 'realizations', definition: 'definitions', interface: 'interfaces' };
/** New IDs for one edit of definitions, interfaces or installations. */
export function instanceIds(p: Project, from = NUMBERS): NewId {
  const sources = new Map<RecordKind, () => string>();
  const record = (kind: RecordKind) => { const next = sources.get(kind) ?? idSource(p, KIND_OF[kind], from); sources.set(kind, next); return next(); };
  return newIdFor(record, usedIds(p));
}

/**
 * New IDs for one edit of blocks and their types, and of what is in them. The beginning says what it is for, and for a part
 * the ID of what holds it: 'ICD-BLK-', 'ICD-BTY-', `${block}-P`, -E, -S or -T, `${port}-A` or -B, `${state}-A`, `${type}-M` or -V.
 */
export function blockIds(p: Project, from: Numbers = NUMBERS): (prefix: string) => string {
  const used = usedIds(p);
  return (prefix) => from.take(prefix, used);
}

/** The ID for one new record. The same one until a record has it, so that it can be shown before. */
export const nextId = (p: Project, kind: NumberedKind, from = NUMBERS): string => idSource(p, kind, from)();

/** An ID for a draft that keeps it until it is applied, however long that takes and whatever else is added meanwhile. */
export const draftId = (p: Project, kind: NumberedKind, from = NUMBERS): string => from.take(PREFIX[kind], usedIds(p));

/** What each record, frame and channel is, in words, by ID. */
function labels(p: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of p.devices) if (x.uid) out.set(x.uid, x.id);
  for (const kind of ['signals', 'messages', 'buses', 'deviceTypes'] as const) for (const x of p[kind] ?? []) out.set(x.id, x.name);
  for (const x of [...(p.records?.definitions ?? []), ...(p.records?.interfaces ?? [])]) out.set(x.id, x.revisions.at(-1)?.name ?? x.id);
  const messages = new Map(p.messages.map((m) => [m.id, m.name]));
  for (const r of p.realizations) for (const id of idsOf(r)) out.set(id, `${messages.get(r.messageId) ?? r.messageId} on ${r.bus}`);
  return out;
}

/** The edited project, with a note of every ID that `before` had and it no longer has, so that they are not given out again. The links of software to what is gone go as well. */
export function keepRemoved(before: Project, given: Project): Project {
  const after = withoutLostLinks(before, given);
  const left = new Set(recordIds(after));
  // An ID of a part begins with that of its block or type, so where that is gone too it says enough.
  const software = [...namesOfSoftware(before)].filter(([id]) => !left.has(id));
  const parts = new Set(software.map(([id]) => id));
  const gone = [...[...labels(before)].filter(([id]) => !left.has(id)), ...software.filter(([id]) => !parts.has(id.slice(0, id.lastIndexOf('-')))).map(([id, x]): [string, string] => [id, x.full])];
  if (!gone.length) return after;
  // What requirement IDs called a device or a bus is not for another one either.
  const codes = before.requirementIds ? [...before.devices.map((d) => ({ id: d.uid, code: d.code })), ...before.buses].flatMap(({ id, code }) => (id && code && !left.has(id) ? [[CODE + id, code]] : [])) : [];
  return { ...after, removedIds: { ...after.removedIds, ...Object.fromEntries([...gone, ...codes]) } };
}

/** Gives a realization's new frames their IDs. One it already has may stay; one it had before is passed over. */
export function numberFrames(p: Project, realizationId: string, frames: Frame[]): void {
  const now = new Set(p.realizations.find((r) => r.id === realizationId)?.frames.map((f) => f.id));
  const gone = new Set([...usedIds(p)].filter((id) => !now.has(id)));
  let n = 0;
  for (const f of frames) {
    do n += 1; while (gone.has(`${realizationId}-F${n}`));
    f.id = `${realizationId}-F${n}`;
  }
}

/** Gives out IDs for new channels of an analog realization. As with frames, one it has had before is passed over. */
export function channelIds(p: Project, realizationId: string): () => string {
  const used = usedIds(p);
  let n = 0;
  return () => {
    do n += 1; while (used.has(`${realizationId}-A${n}`));
    return `${realizationId}-A${n}`;
  };
}
