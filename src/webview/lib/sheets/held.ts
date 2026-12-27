import { recordsBehind } from '../../../storage/records';
import type { Project } from '../../../core/model/types';
import type { DefinitionRevision, MessageDefinition, PublishedMessage, Records } from '../instances/types';
import { once } from '../once';

/**
 * Which messages have a definition of their own that nobody has to know of: one working revision, one LRU that sends it,
 * and no interface that names it. Such a message is on the sheets as it always was. Every other definition has rows of
 * its own on the sheets of version 2, and its messages only say which revision they are sent with.
 */

export interface Held {
  /** Definitions with rows of their own. */
  definitions: MessageDefinition[];
  /** By message, why its content is not changed on the sheets for a single message. */
  why: Map<string, string>;
  revision: Map<string, DefinitionRevision>;
  message: Map<string, PublishedMessage>;
}

const heldIn = once((d: Records): Held => {
  const revision = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const instances = new Map<string, PublishedMessage[]>();
  for (const m of d.messages) instances.set(m.definition, [...(instances.get(m.definition) ?? []), m]);
  const sent = new Map<string, number>();
  const own = new Set<string>();
  for (const r of d.realizations) {
    if (r.encodingId === undefined) continue;
    sent.set(r.encodingId, (sent.get(r.encodingId) ?? 0) + 1);
    if (r.frames.some((f) => Object.keys(f).some((k) => k !== 'id' && k !== 'of'))) own.add(r.encodingId);
  }
  const named = new Set(d.interfaces.flatMap((x) => x.revisions).flatMap((r) => [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]));
  const why = new Map<string, string>();
  const definitions = d.definitions.filter((x) => {
    const mine = x.revisions.flatMap((r) => instances.get(r.id) ?? []);
    const [r] = x.revisions;
    const reason = mine.length > 1 ? 'Several LRUs send this message definition' : x.revisions.some((y) => y.state === 'released') ? 'The definition of this message is released' : x.revisions.length > 1 ? 'The definition of this message has several revisions'
      : named.has(r?.id) ? 'A description has this message' : !mine.length || r.label !== '1' || r.basedOn !== undefined || r.encodings.some((e) => e.name !== undefined || sent.get(e.id) !== 1 || own.has(e.id)) ? 'This message has a definition with rows of its own' : undefined;
    if (reason) for (const m of mine) why.set(m.id, reason);
    return !!reason;
  });
  return { definitions, why, revision, message: new Map(d.messages.map((m) => [m.id, m])) };
});
export const heldOf = (p: Project): Held => heldIn(recordsBehind(p));

/** Why a row about a single message does not change it. */
export const heldText = (why: string) => `${why}, so it is not changed for one message. Change it on the sheets for message definitions.`;

/** The signals of definitions with rows of their own. A new one cannot take their place there. */
export const heldSignals = (p: Project): ReadonlySet<string> => new Set(heldOf(p).definitions.flatMap((x) => x.revisions.flatMap((r) => r.signalIds)));

export const revisionName = (r: { name: string; label: string } | undefined): string | undefined => r && `${r.name} ${r.label}`;
