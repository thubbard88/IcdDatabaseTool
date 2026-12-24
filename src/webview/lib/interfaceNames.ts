import type { Project } from '../model/types';
import type { InterfaceRevision, Records } from './instances/types';
import { once } from './once';
import { isShared } from './sources';

/** By which interface a message is published, for requirement texts. See section 6 of docs/design/redundancy.md. */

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
