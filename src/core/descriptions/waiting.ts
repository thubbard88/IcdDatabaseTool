import type { DeviceType, PortType, Project } from '../model/types';
import { encodingProtocols } from '../eligibility';
import { inputFor, type Expects } from '../expected/carriers';
import { edit } from '../instances/edit';
import { addInterface, editInterface } from '../instances/revisions';
import type { DefinitionRevision, Edited, InstanceDesign, NewId, PublishedMessage } from '../instances/types';
import { interfaceRevision } from '../instances/values';

/**
 * Messages that no LRU sends and no description names yet, such as those of a supplier's sheet that says nothing of who
 * sends them (issue 381). A description takes one with the first word or frame that is entered into it.
 */

/** Where a word or frame is entered. Without a revision, the description says only its ports so far, and the edit begins the rest. */
export interface Place { type: DeviceType; port: PortType; revisionId?: string; /** Present where the unit expects it, and does not send it. */ expects?: Expects }

type Shelf = Pick<InstanceDesign, 'definitions' | 'interfaces' | 'messages' | 'subscriptions' | 'realizations' | 'unplaced'>;

/** Whether nothing says who sends a message, who reads it or on which bus it goes. */
export function isBare(d: Shelf, m: PublishedMessage): boolean {
  return m.publisher === undefined && !m.publishersToSettle?.length && !d.subscriptions.some((s) => s.messageId === m.id)
    && !d.realizations.some((r) => r.messageId === m.id) && !d.unplaced?.some((u) => u.messageId === m.id && u.device !== undefined);
}

/** The latest revision of each such message. */
export function waitingOf(d: Shelf): DefinitionRevision[] {
  const named = new Set(d.interfaces.flatMap((x) => x.revisions).flatMap((r) => [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]));
  return d.definitions.filter((x) => {
    const mine = new Set(x.revisions.map((r) => r.id));
    return x.revisions.every((r) => !named.has(r.id)) && d.messages.every((m) => !mine.has(m.definition) || isBare(d, m));
  }).map((x) => x.revisions.at(-1)!);
}

/**
 * Puts one of them into the description: as sent through the port, or as expected there. A record of it as the message of
 * an LRU goes, since no LRU sends it: each LRU that gets the description has its own.
 */
export function takeWaiting(p: Project, d: InstanceDesign, place: Place, wanted: string, newId: NewId): (Edited & { place: Place; carrier: string }) | undefined {
  const own = place.revisionId ? interfaceRevision(d, place.revisionId) : undefined;
  const message = waitingOf(d).find((r) => r.id === wanted);
  if (!message || own?.state === 'released') return undefined;
  const revisions = new Set(d.definitions.find((x) => x.revisions.includes(message))!.revisions.map((r) => r.id));
  let revisionId = place.revisionId;
  let next = edit(d, (so) => { so.messages = so.messages.filter((m) => !revisions.has(m.definition)); });
  if (!revisionId && !next.problems.length) {
    next = addInterface(next.design, { name: place.type.name, typeIds: [place.type.id], outputs: [], inputs: [] }, '1.0', newId);
    revisionId = next.design.interfaces.at(-1)!.revisions[0].id;
  }
  const { port, expects } = place;
  if (!next.problems.length) {
    next = editInterface(next.design, revisionId!, (y) => (expects
      ? { ...y, inputs: [...y.inputs, inputFor(expects, message.name, y.inputs, message.id, port.id)] }
      : { ...y, outputs: [...y.outputs, { id: '', definition: message.id, required: true, ports: [port.id], encodings: fitting(p, message, port), configurable: [] }] }), newId);
  }
  const now = interfaceRevision(next.design, revisionId!);
  const carrier = (expects ? now?.inputs : now?.outputs)?.at(-1)?.id ?? '';
  // The input has its name now, so the entry that follows does not give it one again.
  return { ...next, carrier, place: { ...place, revisionId, ...(expects ? { expects: { ...expects, name: '' } } : {}) } };
}

const fitting = (p: Project, m: DefinitionRevision, port: PortType): string[] => m.encodings.filter((e) => encodingProtocols(p, m, e).includes(port.protocol)).map((e) => e.id);
