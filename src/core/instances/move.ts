import { edit } from './edit';
import { encodingLabel, setEncoding } from './installed';
import { moveFrames, noteReaders } from './settle';
import { inTurn } from './sharedEdit';
import type { Edited, InstanceDesign, NewId, PublishedMessage } from './types';
import type { Choice, Picks, Upgraded } from './upgrade';
import { definitionRevision, deviceName, deviceOf, messageLabel, messageOf, notPermitted } from './values';

/** Moving what LRUs send to another revision of its definition, where no interface says which one it is. */

/** Whether the interface of its LRU decides which revision a message has. */
export const byInterface = (d: InstanceDesign, m: PublishedMessage): boolean => deviceOf(d, m.publisher)?.interfaceRevision !== undefined;

/** Whether a revision of the interface of its LRU sends a newer revision of the message than the LRU does now. */
export function upgradeWaits(d: InstanceDesign, m: PublishedMessage): boolean {
  const now = deviceOf(d, m.publisher)?.interfaceRevision;
  const order = d.definitions.find((x) => x.revisions.some((r) => r.id === m.definition))?.revisions.map((r) => r.id) ?? [];
  const sends = d.interfaces.find((x) => x.revisions.some((r) => r.id === now))?.revisions.flatMap((r) => r.outputs.map((o) => o.definition)) ?? [];
  return now !== undefined && sends.some((id) => order.indexOf(id) > order.indexOf(m.definition));
}

/** Moves the given messages, and no other. Messages, transmissions and frames that stay keep their IDs. */
export const moveInstances = (d: InstanceDesign, messageIds: string[], revisionId: string, newId: NewId): Edited => edit(d, (next, notes) => {
  const to = definitionRevision(next, revisionId);
  const owner = next.definitions.find((x) => x.revisions.some((r) => r.id === revisionId));
  if (!to || !owner) return [`There is no definition revision ${revisionId}.`];
  for (const id of messageIds) {
    const m = messageOf(next, id);
    if (!m) return [`There is no message ${id}.`];
    if (byInterface(next, m)) return [`${deviceName(next, m.publisher!)} publishes what its description says. Upgrade its description.`];
    if (!owner.revisions.some((r) => r.id === m.definition)) return [`${messageLabel(next, m)} is not of the definition ${to.name}.`];
    if (m.definition === revisionId) continue;
    m.definition = revisionId;
    for (const r of next.realizations.filter((x) => x.messageId === id)) {
      moveFrames(next, r, to, newId, notes);
      for (const f of r.frames) for (const s of notPermitted(next, r, f)) notes.push({ kind: 'value not permitted', device: m.publisher ?? '', record: f.id, text: `${f.id} sets its own ${s}, which no description permits for ${to.name} ${to.label}.` });
    }
    noteReaders(next, next.subscriptions.filter((s) => s.messageId === id), notes);
  }
});

/** The same function reviews and applies, so that what is applied is what was shown. An encoding that the revision does not have is the one thing to choose. */
export function moveWith(d: InstanceDesign, messageIds: string[], revisionId: string, picks: Picks, newId: NewId): Upgraded {
  const moved = moveInstances(d, messageIds, revisionId, newId);
  if (moved.problems.length) return { ...moved, choices: [] };
  const to = definitionRevision(moved.design, revisionId)!;
  const gone = moved.design.realizations.filter((r) => messageIds.includes(r.messageId) && r.encodingId !== undefined && !to.encodings.some((e) => e.id === r.encodingId));
  const keyOf = (id: string) => `encoding:${id}`;
  const choices = gone.map((r): Choice => {
    const m = messageOf(moved.design, r.messageId)!;
    return {
      key: keyOf(r.id), device: m.publisher ?? '', text: `${r.id} of ${messageLabel(moved.design, m)} uses an encoding that ${to.name} ${to.label} does not have.`, otherwise: 'Keep it, as an error',
      options: to.encodings.map((e) => ({ value: e.id, label: encodingLabel(moved.design, revisionId, e.id) })),
    };
  });
  const chosen = gone.filter((r) => to.encodings.some((e) => e.id === picks[keyOf(r.id)]));
  const settled = inTurn(chosen.map((r) => (x, give) => setEncoding(x, r.id, picks[keyOf(r.id)], give)))(moved.design, newId);
  return settled.problems.length ? { design: d, problems: settled.problems, notes: [], choices } : { ...settled, notes: [...moved.notes, ...settled.notes], choices };
}
