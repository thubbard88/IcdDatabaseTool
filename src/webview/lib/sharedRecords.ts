import type { Device, Message, Project } from '../model/types';
import type { InstanceDesign, InstalledDevice, InterfaceDefinition, MessageDefinition, PublishedMessage, RevisionHead } from './instances/types';
import { once } from './once';
import { publishersOf } from './routing';

/**
 * Message definitions and interfaces of the project on screen, for what lists and names its records. A project without
 * an interface, and without a definition that two LRUs publish, has nothing to tell apart: it is shown as it always was.
 */

type Kept = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages' | 'subscriptions' | 'realizations'>;
export const recordsOf = (p: Project): Kept | undefined => (p as Project & { records?: Kept }).records;
export const pinOf = (d: Device): string | undefined => (d as Partial<InstalledDevice>).interfaceRevision;

interface Shared {
  definitions: MessageDefinition[];
  interfaces: InterfaceDefinition[];
  /** By the ID of the definition, or of one of its revisions. */
  definition: Map<string, MessageDefinition>;
  interface: Map<string, InterfaceDefinition>;
  /** By the ID of a definition revision. */
  instances: Map<string, PublishedMessage[]>;
  /** Messages whose definition has another instance: a name alone does not say which is meant. */
  several: Set<string>;
}
const byId = <T extends { id: string; revisions: RevisionHead[] }>(xs: T[]) => new Map(xs.flatMap((x) => [x.id, ...x.revisions.map((r) => r.id)].map((id) => [id, x] as const)));

const index = once((r: Kept): { shared?: Shared } => {
  const definition = byId(r.definitions);
  const instances = new Map<string, PublishedMessage[]>();
  const count = new Map<string, number>();
  for (const m of r.messages) {
    const same = instances.get(m.definition);
    if (same) same.push(m); else instances.set(m.definition, [m]);
    const owner = definition.get(m.definition)?.id;
    if (owner) count.set(owner, (count.get(owner) ?? 0) + 1);
  }
  const several = new Set(r.messages.filter((m) => (count.get(definition.get(m.definition)?.id ?? '') ?? 0) > 1).map((m) => m.id));
  if (!r.interfaces.length && !several.size) return {};
  return { shared: { definitions: r.definitions, interfaces: r.interfaces, definition, interface: byId(r.interfaces), instances, several } };
});

export function sharedOf(p: Project): Shared | undefined {
  const r = recordsOf(p);
  return r && index(r).shared;
}

/** What a definition and an interface have in common. */
export type Revised = { id: string; revisions: (RevisionHead & { name: string })[] };
/** The revision with this ID, or the newest one. What a definition or an interface is called is part of it. */
export const revisionIn = <R extends RevisionHead>(x: { revisions: R[] }, id?: string): R => x.revisions.find((r) => r.id === id) ?? x.revisions[x.revisions.length - 1];

/** Who publishes a message, where its name does not say which one is meant. */
export const sourceOf = (p: Project, m: Message): string | undefined => (sharedOf(p)?.several.has(m.id) ? publishersOf(p, m).join(', ') || undefined : undefined);
/** "ADC-L.AirData_Status" where several LRUs publish it, and otherwise its name. For display: nothing refers to it. */
export const calledWithSource = (p: Project, m: Message): string => { const from = sourceOf(p, m); return from ? `${from}.${m.name}` : m.name; };
