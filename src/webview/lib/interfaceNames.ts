import type { Project } from '../model/types';
import type { InterfaceRevision, Records, RevisionHead } from './instances/types';
import { once } from './once';
import { definitionKey, isShared } from './sources';

/** By which interface a message is published, for requirement texts, and which revisions a release uses. See section 6 of docs/design/redundancy.md. */

export interface PublishedBy {
  /** The name in its latest revision, so that installations of two revisions are called the same. */
  name: string;
  /** Place among the interfaces of the project. */
  place: number;
}

const known = once((r: Records) => ({
  messages: new Map(r.messages.map((m) => [m.id, m])),
  interfaces: new Map(r.interfaces.flatMap((x, place) => x.revisions.map((revision): [string, PublishedBy & { revision: InterfaceRevision }] => [revision.id, { name: x.revisions[x.revisions.length - 1].name, place, revision }]))),
}));
const deviceByRecord = once((devices: Project['devices']) => new Map(devices.map((d) => [d.uid ?? d.id, d])));

export function interfaceOf(p: Project, messageId: string): PublishedBy | undefined {
  const r = p.records && known(p.records);
  const m = r?.messages.get(messageId);
  const own = m?.publisher === undefined ? undefined : r!.interfaces.get(deviceByRecord(p.devices).get(m.publisher)?.interfaceRevision ?? '');
  return own?.revision.outputs.some((o) => o.id === m!.output) ? own : undefined;
}

/** Whether a requirement says which LRU a message is from. With an interface also while it is the only one, so that a second LRU changes no text of the first. */
export const namesSource = (p: Project, messageId: string): boolean => !!interfaceOf(p, messageId) || isShared(p, messageId);

/** Whether some message comes from several LRUs. Files say more only then, and those of any other project stay as they are. */
export const hasSeveralSources = (p: Project): boolean => p.messages.some((m) => isShared(p, m.id));

/** A copy made only to calculate with has lost the records. This gives it those of the project it was made from. */
export const withRecordsOf = (p: Project, copy: Project): Project => (p.records ? { ...copy, records: p.records } : copy);

export interface WorkingRevision { id: string; name: string; label: string }
/**
 * Working revisions in use that are, or are about to be, shared: of an interface, or of a definition that an interface names,
 * that has several instances or another revision. Every message of an older project has a working definition of its own, and
 * that says nothing.
 */
export function workingRevisions(p: Project): WorkingRevision[] {
  const r = p.records;
  if (!r) return [];
  const pinned = new Set(p.devices.map((d) => d.interfaceRevision));
  const used = new Map(r.messages.map((m) => [m.definition, m.id]));
  const shared = new Set(r.messages.filter((m) => isShared(p, m.id)).map((m) => definitionKey(p, m.id)));
  const offered = new Set(r.interfaces.flatMap((x) => x.revisions.flatMap((v) => [...v.outputs.map((o) => o.definition), ...v.inputs.flatMap((i) => i.accepts)])));
  const open = (revisions: (RevisionHead & { name: string })[], counts: (id: string) => boolean) => revisions.filter((v) => v.state === 'working' && counts(v.id)).map(({ id, name, label }) => ({ id, name, label }));
  return [
    ...r.interfaces.flatMap((x) => open(x.revisions, (id) => pinned.has(id))),
    ...r.definitions.flatMap((x) => open(x.revisions, (id) => used.has(id) && (offered.has(id) || x.revisions.length > 1 || shared.has(definitionKey(p, used.get(id)!))))),
  ];
}
