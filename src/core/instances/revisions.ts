import { signalProblems } from './findings';
import { hardwareIds } from './hardware';
import { hardwareProblems, retiredScalings } from './hardwareChecks';
import { settle, moveFrames } from './settle';
import { allRevisions, edit, revisionSum, type AnyRevision } from './edit';
import type { DefinitionContent, DefinitionRevision, Edited, InstanceDesign, InterfaceContent, InterfaceRevision, NewId, RevisionHead, SupplierSheet } from './types';
import { nextLabel } from './labels';
import { list } from '../routing';
import { definitionRevision, interfaceRevision, setHere } from './values';

/** The edits of shared records: definitions, interfaces and their revisions. */

/** What a revision keeps through an edit that is not about it. A new revision does not get it. */
const sheetsOf = (r: InterfaceRevision): Pick<InterfaceRevision, 'supplierSheets'> => (r.supplierSheets ? { supplierSheets: r.supplierSheets } : {});

const contentOf = <T extends RevisionHead & { supplierSheets?: unknown }>(r: T): Omit<T, keyof RevisionHead | 'supplierSheets'> => {
  const { id: _id, label: _label, state: _state, released: _released, basedOn: _basedOn, origin: _origin, supplierSheets: _sheets, ...content } = structuredClone(r);
  return content;
};
const missing = (id: string) => [`There is no revision ${id}.`];
const isReleased = (r: AnyRevision) => [`${r.name} ${r.label} is released and cannot be changed. Make a new revision.`];
/** The definition or interface that a revision belongs to. */
const ownerOf = (d: InstanceDesign, id: string) => d.definitions.find((x) => x.revisions.some((r) => r.id === id)) ?? d.interfaces.find((x) => x.revisions.some((r) => r.id === id));
/** Parts of the shape "id" that an editor hands over. A new one comes with an empty ID. One that it never had is refused. */
function numbered(parts: { id: string }[], known: Set<string>, give: () => string): string[] {
  const problems: string[] = [];
  for (const x of parts) {
    if (!x.id) x.id = give();
    else if (!known.has(x.id)) problems.push(`${x.id} is not a part of this record. Leave the ID of a new part empty.`);
  }
  return problems;
}
function numberEncodings(content: DefinitionContent, owner: string, known: Set<string>, newId: NewId): string[] {
  return [
    ...numbered(content.encodings, known, () => newId('encoding', owner)),
    ...content.encodings.flatMap((e) => numbered(e.frames, known, () => newId('encodingFrame', e.id))),
  ];
}
const numberPins = (content: InterfaceContent, owner: string, known: Set<string>, newId: NewId): string[] =>
  [...numbered(content.outputs, known, () => newId('output', owner)), ...numbered(content.inputs, known, () => newId('input', owner)), ...numberHardware(content, owner, known, newId)];
/** A contact can name a connector that is new as well by what it is called on the unit, as that has no ID yet. */
function numberHardware({ hardware }: InterfaceContent, owner: string, known: Set<string>, newId: NewId): string[] {
  if (!hardware) return [];
  const { connectors = [], discretes = [], analog = [] } = hardware;
  const parts = [...connectors, ...discretes, ...analog];
  const problems = numbered(parts, known, () => newId('hardware', owner));
  for (const x of [...discretes, ...analog]) problems.push(...numbered(x.modes, known, () => newId('hardwareMode', x.id)));
  for (const x of discretes) problems.push(...numbered(x.wires, known, () => newId('hardwareWire', x.id)));
  const ids = new Set(connectors.map((c) => c.id));
  const named = (at: { connector: string } | undefined) => { if (at && !ids.has(at.connector)) at.connector = connectors.find((c) => c.ref === at.connector)?.id ?? at.connector; };
  for (const x of discretes) for (const w of x.wires) named(w.contact);
  for (const x of analog) for (const m of x.modes) named(m.end.pins);
  return problems;
}

const encodingParts = (r: DefinitionContent) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]);
const pinParts = (r: InterfaceContent) => [...[...r.outputs, ...r.inputs].map((x) => x.id), ...hardwareIds(r.hardware)];

/** A new definition with its first revision, which is a working one. */
export const addDefinition = (d: InstanceDesign, content: DefinitionContent, label: string, newId: NewId): Edited => edit(d, (next) => {
  const id = newId('definition');
  const copy = structuredClone(content);
  const problems = numberEncodings(copy, id, new Set(), newId);
  next.definitions.push({ id, revisions: [{ ...copy, id: newId('revision', id), label, state: 'working' }] });
  return problems;
});
export const addInterface = (d: InstanceDesign, content: InterfaceContent, label: string, newId: NewId): Edited => edit(d, (next) => {
  const id = newId('interface');
  const copy = structuredClone(content);
  const problems = [...numberPins(copy, id, new Set(), newId), ...interfaceProblems(next, copy)];
  next.interfaces.push({ id, revisions: [{ ...copy, id: newId('revision', id), label, state: 'working' }] });
  return problems;
});

/** What an interface cannot say, because what it names does not exist. */
function interfaceProblems(d: InstanceDesign, content: InterfaceContent): string[] {
  return [
    ...content.outputs.flatMap((o) => {
      const r = definitionRevision(d, o.definition);
      if (!r) return [`Output ${o.id} names the definition revision ${o.definition}, which does not exist.`];
      return o.encodings.filter((e) => !r.encodings.some((x) => x.id === e)).map((e) => `Output ${o.id} names the encoding ${e}, which ${r.name} ${r.label} does not have.`);
    }),
    ...content.inputs.flatMap((i) => i.accepts.filter((x) => !definitionRevision(d, x)).map((x) => `Need ${i.name} accepts ${x}, which does not exist.`)),
    ...hardwareProblems(d, content),
  ];
}

/**
 * Changes a working definition, for every LRU that uses it. Wiring, subscriptions and what an installation has set stay
 * as they are, as they are in other records. The one thing that follows is the list of frames: a transmission has an
 * entry for each shared frame, so one that is added or removed here is added or removed there.
 */
export const editDefinition = (d: InstanceDesign, revisionId: string, change: (content: DefinitionContent) => DefinitionContent, newId: NewId): Edited => edit(d, (next, notes) => {
  const owner = next.definitions.find((x) => x.revisions.some((r) => r.id === revisionId));
  const at = owner?.revisions.findIndex((r) => r.id === revisionId) ?? -1;
  if (!owner || at < 0) return missing(revisionId);
  const old = owner.revisions[at];
  if (old.state === 'released') return isReleased(old);

  const content = change(contentOf(old));
  const problems = numberEncodings(content, owner.id, new Set(owner.revisions.flatMap(encodingParts)), newId);
  const { id, label, state, basedOn } = old;
  const now: DefinitionRevision = { ...content, id, label, state, ...(basedOn === undefined ? {} : { basedOn }) };
  owner.revisions[at] = now;

  const gone = old.encodings.filter((e) => !now.encodings.some((x) => x.id === e.id)).map((e) => e.id);
  for (const r of next.interfaces.flatMap((x) => x.revisions)) {
    for (const o of r.outputs) if (o.definition === id && o.encodings.some((e) => gone.includes(e))) problems.push(`An encoding that ${r.name} ${r.label} offers cannot be removed.`);
  }
  const mine = new Set(next.messages.filter((m) => m.definition === id).map((m) => m.id));
  for (const r of next.realizations.filter((x) => mine.has(x.messageId))) {
    if (r.encodingId && gone.includes(r.encodingId)) problems.push(`${r.id} uses the encoding ${r.encodingId}, so it cannot be removed.`);
    const left = new Set(now.encodings.find((e) => e.id === r.encodingId)?.frames.map((f) => f.id));
    // What somebody entered for one LRU does not go away because of an edit made for all of them.
    for (const f of r.frames) if (f.of && !left.has(f.of) && setHere(f).length) problems.push(`${f.id} has values of its own, so its frame cannot be removed. Take them back first.`);
    if (!problems.length) moveFrames(next, r, now, newId, notes);
  }
  return problems;
});

/** Changes a working interface. The LRUs pinned to it follow, as they do in an upgrade. */
export const editInterface = (d: InstanceDesign, revisionId: string, change: (content: InterfaceContent) => InterfaceContent, newId: NewId): Edited => edit(d, (next, notes) => {
  const owner = next.interfaces.find((x) => x.revisions.some((r) => r.id === revisionId));
  const at = owner?.revisions.findIndex((r) => r.id === revisionId) ?? -1;
  if (!owner || at < 0) return missing(revisionId);
  const old = owner.revisions[at];
  if (old.state === 'released') return isReleased(old);

  const content = change(contentOf(old));
  const problems = [...numberPins(content, owner.id, new Set(owner.revisions.flatMap(pinParts)), newId), ...interfaceProblems(next, content)];
  const { id, label, state, basedOn } = old;
  owner.revisions[at] = { ...content, id, label, state, ...(basedOn === undefined ? {} : { basedOn }), ...sheetsOf(old) } as InterfaceRevision;
  if (!problems.length) for (const device of next.devices.filter((x) => x.interfaceRevision === id)) settle(next, device, newId, notes);
  return problems;
});

/** What stands in the way of releasing a revision. */
export function releaseProblems(d: InstanceDesign, revisionId: string): string[] {
  const definition = definitionRevision(d, revisionId);
  if (definition) return definition.state === 'released' ? [`${definition.name} ${definition.label} is released already.`] : signalProblems(d, definition);
  const own = interfaceRevision(d, revisionId);
  if (!own) return missing(revisionId);
  if (own.state === 'released') return [`${own.name} ${own.label} is released already.`];
  const named = new Set([...own.outputs.map((o) => o.definition), ...own.inputs.flatMap((i) => i.accepts)]);
  return [
    ...interfaceProblems(d, own), ...retiredScalings(d, own),
    ...[...named].flatMap((id) => { const r = definitionRevision(d, id); return r?.state === 'working' ? [`${r.name} ${r.label} is not released yet.`] : []; }),
  ];
}
/** Makes the content of revisions final, in one edit: all of them, or none. A definition goes before the interface that names it. */
export const releaseAll = (d: InstanceDesign, ids: string[], by: string, date: string): Edited => edit(d, (next) => {
  const problems: string[] = [];
  const isInterface = new Set(next.interfaces.flatMap((x) => x.revisions.map((r) => r.id)));
  const revisions = new Map(allRevisions(next).map((r) => [r.id, r]));
  for (const id of [...ids].sort((a, b) => Number(isInterface.has(a)) - Number(isInterface.has(b)))) {
    const wrong = releaseProblems(next, id);
    problems.push(...wrong);
    if (wrong.length) continue;
    const r = revisions.get(id)!;
    r.state = 'released';
    r.released = { by, date, checksum: revisionSum(r) };
  }
  return problems;
});
export const release = (d: InstanceDesign, revisionId: string, by: string, date: string): Edited => releaseAll(d, [revisionId], by, date);
/** The revisions that `after` has released and `before` has not, as messages name them: "AirData_Status 1.3". */
export function newlyReleased(before: InstanceDesign, after: InstanceDesign): string[] {
  const was = new Set(allRevisions(before).filter((r) => r.state === 'released').map((r) => r.id));
  return allRevisions(after).filter((r) => r.state === 'released' && !was.has(r.id)).map((r) => `${r.name} ${r.label}`);
}

/** Copies a released revision into a new working one. Its parts keep their IDs, and nothing uses it yet. */
export const reviseFrom = (d: InstanceDesign, revisionId: string, label: string, newId: NewId): Edited => edit(d, (next) => {
  const owner = ownerOf(next, revisionId);
  const from = owner?.revisions.find((r) => r.id === revisionId);
  if (!owner || !from) return missing(revisionId);
  if (from.state !== 'released') return [`${from.name} ${from.label} is not released yet, so it can be edited as it is.`];
  if (owner.revisions.some((r) => r.label === label)) return [`${from.name} has a revision ${label} already.`];
  (owner.revisions as AnyRevision[]).push({ ...contentOf(from as AnyRevision), id: newId('revision', owner.id), label, state: 'working', basedOn: from.id } as AnyRevision);
});

/** What uses a revision, in words. */
export function revisionUses(d: InstanceDesign, revisionId: string): string[] {
  return [
    ...d.messages.filter((m) => m.definition === revisionId).map((m) => `${m.id} is an instance of it.`),
    ...d.devices.filter((x) => x.interfaceRevision === revisionId).map((x) => `${x.name ?? x.id} is pinned to it.`),
    ...d.interfaces.flatMap((x) => x.revisions).filter((r) => r.outputs.some((o) => o.definition === revisionId) || r.inputs.some((i) => i.accepts.includes(revisionId))).map((r) => `${r.name} ${r.label} names it.`),
  ];
}
/** Deletes a working revision that nothing uses, and with the last one the record itself. */
export const removeRevision = (d: InstanceDesign, revisionId: string): Edited => edit(d, (next) => {
  const r = allRevisions(next).find((x) => x.id === revisionId);
  if (!r) return missing(revisionId);
  if (r.state === 'released') return [`${r.name} ${r.label} is released and cannot be deleted.`];
  const uses = revisionUses(next, revisionId);
  if (uses.length) return uses;
  for (const x of [...next.definitions, ...next.interfaces]) x.revisions = (x.revisions as AnyRevision[]).filter((y) => y.id !== revisionId) as never;
  next.definitions = next.definitions.filter((x) => x.revisions.length);
  next.interfaces = next.interfaces.filter((x) => x.revisions.length);
});

/** What a new revision of an interface says that the one before does not. */
export interface RevisedContent {
  /** By DefinitionRevision.id: its new content, or undefined where the interface no longer sends it. */
  definitions: Map<string, (content: DefinitionContent) => DefinitionContent | undefined>;
  /** The interface, once its outputs name the new messages. */
  content: (x: InterfaceContent) => InterfaceContent;
  /** Signals that the messages are the first to carry. */
  signals: InstanceDesign['signals'];
  /** The sheets of a supplier that it is made from, once all new parts have their IDs. */
  sheets?: (d: InstanceDesign, made: InterfaceRevision) => SupplierSheet[];
}
/**
 * A new revision of an interface with the messages that change, as one edit. A released revision gets a new one after it.
 * A working one takes the change itself, and only while nobody else has it: an LRU never gets it unasked.
 */
export function reviseTogether(d: InstanceDesign, interfaceId: string, x: RevisedContent, newId: NewId): Edited & { revision?: string } {
  let revision: string | undefined;
  const done = edit(d, (next) => {
    const home = next.interfaces.find((o) => o.revisions.some((r) => r.id === interfaceId));
    const from = home?.revisions.find((r) => r.id === interfaceId);
    if (!home || !from) return missing(interfaceId);
    const pinned = next.devices.filter((o) => o.interfaceRevision === interfaceId).map((o) => o.name ?? o.id);
    if (from.state === 'working' && pinned.length) return [`${from.name} ${from.label} is a working revision that ${list(pinned)} ${pinned.length === 1 ? 'uses' : 'use'}, so ${pinned.length === 1 ? 'it' : 'they'} would change at once. Release it first.`];
    const problems: string[] = [];
    next.signals.push(...x.signals);
    const named = new Map<string, string | undefined>();
    const owners = new Map(next.definitions.flatMap((o) => o.revisions.map((r) => [r.id, o] as const)));
    for (const [id, change] of x.definitions) {
      const owner = owners.get(id);
      const old = owner?.revisions.find((r) => r.id === id);
      if (!owner || !old) { problems.push(...missing(id)); continue; }
      const content = change(contentOf(old));
      if (!content) { named.set(id, undefined); continue; }
      problems.push(...numberEncodings(content, owner.id, new Set(owner.revisions.flatMap(encodingParts)), newId));
      if (old.state === 'released') {
        const made: DefinitionRevision = { ...content, id: newId('revision', owner.id), label: nextLabel(owner.revisions, old.label), state: 'working', basedOn: old.id };
        owner.revisions.push(made);
        named.set(id, made.id);
        continue;
      }
      const others = [...next.interfaces.flatMap((o) => o.revisions).filter((r) => r.id !== interfaceId && (r.outputs.some((o) => o.definition === id) || r.inputs.some((i) => i.accepts.includes(id)))).map((r) => `${r.name} ${r.label}`), ...next.messages.filter((m) => m.definition === id).map((m) => m.id)];
      if (others.length) problems.push(`${old.name} ${old.label} is a working revision that ${list([...new Set(others)].slice(0, 5))} ${others.length === 1 ? 'has' : 'have'} too. Release it first.`);
      owner.revisions[owner.revisions.indexOf(old)] = { ...content, id, label: old.label, state: 'working', ...(old.basedOn === undefined ? {} : { basedOn: old.basedOn }) };
    }
    const own = contentOf(from);
    const content = x.content({ ...own, outputs: own.outputs.flatMap((o) => { if (!named.has(o.definition)) return [o]; const to = named.get(o.definition); return to ? [{ ...o, definition: to }] : []; }) });
    problems.push(...numberPins(content, home.id, new Set(home.revisions.flatMap(pinParts)), newId), ...interfaceProblems(next, content));
    if (from.state === 'released') {
      revision = newId('revision', home.id);
      home.revisions.push({ ...content, id: revision, label: nextLabel(home.revisions, from.label), state: 'working', basedOn: from.id });
    } else {
      revision = from.id;
      home.revisions[home.revisions.indexOf(from)] = { ...content, id: from.id, label: from.label, state: 'working', ...(from.basedOn === undefined ? {} : { basedOn: from.basedOn }), ...sheetsOf(from) };
    }
    const made = home.revisions.find((r) => r.id === revision)!;
    if (x.sheets && !problems.length) made.supplierSheets = x.sheets(next, made);
    return problems;
  });
  return done.problems.length || revision === undefined ? done : { ...done, revision };
}
