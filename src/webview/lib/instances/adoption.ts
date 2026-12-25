import { byInterface } from './move';
import type { InstanceDesign, InterfaceDefinition, InterfaceRevision, PublishedMessage } from './types';
import { definitionRevision, deviceName, deviceOf, inputsOf } from './values';
import { acceptsMessage } from '../expected/source';

/** What is left to do until LRUs send a new revision of a message, in an order in which every receiver can read what it gets. */

/** LRUs of one interface that are not ready yet. */
export interface Behind {
  owner: InterfaceDefinition;
  lrus: string[];
  /** The newest revision of the interface that would make them ready. */
  ready?: InterfaceRevision;
}

function grouped(d: InstanceDesign, found: { device: string; fits: (r: InterfaceRevision) => boolean }[]): Behind[] {
  return d.interfaces.flatMap((owner): Behind[] => {
    const mine = found.filter((x) => owner.revisions.some((r) => r.id === deviceOf(d, x.device)?.interfaceRevision));
    if (!mine.length) return [];
    return [{ owner, lrus: [...new Set(mine.map((x) => deviceName(d, x.device)))], ready: owner.revisions.filter((r) => mine.every((x) => x.fits(r))).at(-1) }];
  });
}

/** The receivers of these messages that do not accept the revision that the message has here. */
export const receiversBehind = (d: InstanceDesign, messages: PublishedMessage[]): Behind[] => grouped(d, messages.flatMap((m) => d.subscriptions
  .filter((s) => s.messageId === m.id && inputsOf(d, s.device).some((i) => i.id === s.input && !acceptsMessage(d, i, d.devices.find((x) => x.id === s.device), m.id)))
  .map((s) => ({ device: s.device, fits: (r: InterfaceRevision) => r.inputs.some((i) => i.id === s.input && i.accepts.includes(m.definition)) }))));

export interface Adoption {
  receivers: Behind[];
  senders: Behind[];
  /** LRUs that send an older revision and have no interface. They move on the page of the message. */
  free: string[];
}

/** For a revision that nobody sends yet, while LRUs send an older one. Otherwise nothing is left to say. */
export function adoptionOf(d: InstanceDesign, revisionId: string): Adoption | undefined {
  const revisions = d.definitions.find((x) => x.revisions.some((r) => r.id === revisionId))?.revisions ?? [];
  const older = revisions.slice(0, revisions.findIndex((r) => r.id === revisionId)).map((r) => r.id);
  const now = d.messages.filter((m) => older.includes(m.definition));
  if (!now.length || d.messages.some((m) => m.definition === revisionId)) return undefined;
  const bound = now.filter((m) => byInterface(d, m));
  return {
    receivers: receiversBehind(d, now.map((m) => ({ ...m, definition: revisionId }))),
    senders: grouped(d, bound.map((m) => ({ device: m.publisher!, fits: (r) => r.outputs.some((o) => o.definition === revisionId) }))),
    free: now.filter((m) => !bound.includes(m)).map((m) => (m.publisher ? deviceName(d, m.publisher) : m.id)),
  };
}

/** The definitions that an interface revision names and that still wait for LRUs to send them. */
export const waitingIn = (d: InstanceDesign, r: InterfaceRevision) => [...new Set([...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)])]
  .filter((id) => adoptionOf(d, id)).map((id) => definitionRevision(d, id)!);
