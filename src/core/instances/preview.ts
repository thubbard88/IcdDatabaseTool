import type { InstanceDesign } from './types';

/** What an edit of a shared revision reaches, for the person to see before it is applied. */

export interface Reach {
  installations: string[];
  transmissions: string[];
  subscriptions: string[];
}
export function reachOf(d: InstanceDesign, revisionId: string): Reach {
  const pinned = new Set(d.devices.filter((x) => x.interfaceRevision === revisionId).map((x) => x.id));
  const messages = d.messages.filter((m) => m.definition === revisionId || (m.publisher !== undefined && pinned.has(m.publisher)));
  const ids = new Set(messages.map((m) => m.id));
  return {
    installations: [...new Set([...pinned, ...messages.flatMap((m) => m.publisher ?? [])])],
    transmissions: d.realizations.filter((r) => ids.has(r.messageId)).map((r) => r.id),
    subscriptions: d.subscriptions.filter((s) => ids.has(s.messageId) || pinned.has(s.device)).map((s) => s.id),
  };
}
