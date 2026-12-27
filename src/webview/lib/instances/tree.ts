import type { Message } from '../../../core/model/types';
import { isShared } from './sharedChange';
import type { InstanceDesign, MessageDefinition } from './types';

/** One line of the list of messages: a message as it always was, or a shared definition with all its messages. */
export interface Entry {
  /** Message.id, or MessageDefinition.id for a definition. */
  id: string;
  name: string;
  subsystemId: string;
  /** Message.id of each. */
  messages: string[];
  definition?: string;
}

/** The definition a message belongs to, when it is one that has its own page. */
export function sharedDefinition(d: InstanceDesign, messageId: string | undefined): MessageDefinition | undefined {
  const revision = d.messages.find((m) => m.id === messageId)?.definition;
  const owner = revision === undefined ? undefined : d.definitions.find((x) => x.revisions.some((r) => r.id === revision));
  return owner && isShared(d, owner) ? owner : undefined;
}

/** The messages in their order, with one entry for each shared definition. One that no LRU sends is at the end. */
export function entriesOf(messages: Message[], d: InstanceDesign): Entry[] {
  const owner = new Map(d.definitions.flatMap((x) => (isShared(d, x) ? x.revisions.map((r) => [r.id, x] as const) : [])));
  const revision = new Map(d.messages.map((m) => [m.id, m.definition]));
  const entries = new Map<string, Entry>();
  const entry = (x: MessageDefinition): Entry => {
    const { name, subsystemId } = x.revisions[x.revisions.length - 1];
    return { id: x.id, name, subsystemId, messages: [], definition: x.id };
  };
  const out: Entry[] = [];
  for (const m of messages) {
    const x = owner.get(revision.get(m.id) ?? '');
    if (!x) { out.push({ id: m.id, name: m.name, subsystemId: m.subsystemId, messages: [m.id] }); continue; }
    let mine = entries.get(x.id);
    if (!mine) { entries.set(x.id, mine = entry(x)); out.push(mine); }
    mine.messages.push(m.id);
  }
  return [...out, ...[...new Set(owner.values())].filter((x) => !entries.has(x.id)).map(entry)];
}
