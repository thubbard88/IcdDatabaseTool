import { canonical } from '../sha256';
import { edit } from './edit';
import { nextLabel } from './labels';
import { editDefinition, reviseFrom } from './revisions';
import { inTurn } from './sharedEdit';
import type { DefinitionContent, DefinitionRevision, Edited, InstanceDesign, MessageDefinition, NewId } from './types';

/** What an edit made anywhere in the workbench does to definitions that others share. */

/** A message that one LRU sends and no interface names is shown as it always was: it shares nothing. */
export const isShared = (d: Pick<InstanceDesign, 'messages' | 'interfaces'>, x: MessageDefinition): boolean => {
  const mine = new Set(x.revisions.map((r) => r.id));
  return x.revisions.length > 1 || x.revisions.some((r) => r.state === 'released') || d.messages.filter((m) => mine.has(m.definition)).length !== 1
    || d.interfaces.some((i) => i.revisions.some((r) => r.outputs.some((o) => mine.has(o.definition)) || r.inputs.some((y) => y.accepts.some((a) => mine.has(a)))));
};

export interface DefinitionChange {
  definition: MessageDefinition;
  before: DefinitionRevision;
  after: DefinitionRevision;
}

/** Whether only a way of sending it came or went. Nobody who sends it another way has anything of that. */
const othersKeepAll = (a: DefinitionRevision, b: DefinitionRevision): boolean => {
  const { encodings: was, ...x } = a;
  const { encodings: is, ...y } = b;
  const old = new Map(was.map((e) => [e.id, e]));
  return canonical(x) === canonical(y) && is.every((e) => !old.has(e.id) || canonical(old.get(e.id)) === canonical(e));
};

/**
 * The revisions that an edit changes and that need a word first. A released one cannot be changed at all. A working one
 * can, but whoever made the edit may have meant one LRU and reached several.
 */
export function definitionChanges(before: Pick<InstanceDesign, 'definitions' | 'messages' | 'interfaces'>, after: Pick<InstanceDesign, 'definitions'>): { released: DefinitionChange[]; shared: DefinitionChange[] } {
  const [released, shared]: DefinitionChange[][] = [[], []];
  if (before.definitions === after.definitions) return { released, shared };
  const next = new Map(after.definitions.map((x) => [x.id, x]));
  for (const definition of before.definitions) {
    const now = next.get(definition.id);
    if (!now || now === definition) continue;
    for (const r of definition.revisions) {
      const is = now.revisions.find((x) => x.id === r.id);
      // A release is no change of content.
      if (!is || is === r || is.state !== r.state || canonical(is) === canonical(r)) continue;
      const change = { definition, before: r, after: is };
      if (r.state === 'released') released.push(change);
      else if (isShared(before, definition) && !othersKeepAll(r, is)) shared.push(change);
    }
  }
  return { released, shared };
}

/** The label that a new revision with a refused change would get. */
export const labelFor = (x: DefinitionChange): string => nextLabel(x.definition.revisions, x.before.label);

/** Signals and subsystems that a changed revision names and that the refused edit was the first to make. */
const withNew = (changes: DefinitionChange[], from: InstanceDesign) => (d: InstanceDesign): Edited => edit(d, (next) => {
  const added = <T extends { id: string }>(all: T[], has: T[], named: (id: string) => boolean) => all.filter((x) => named(x.id) && !has.some((y) => y.id === x.id)).map((x) => structuredClone(x));
  next.signals.push(...added(from.signals, next.signals, (id) => changes.some((x) => x.after.signalIds.includes(id))));
  next.subsystems.push(...added(from.subsystems, next.subsystems, (id) => changes.some((x) => x.after.subsystemId === id)));
});

/** Makes a new working revision with each change that a released one refused. Nobody moves to it by that. `from` is the design as the refused edit left it. */
export const intoNewRevisions = (changes: DefinitionChange[], from: InstanceDesign) => (d: InstanceDesign, newId: NewId): Edited =>
  inTurn([withNew(changes, from), ...changes.flatMap((x) => [
    (y: InstanceDesign) => reviseFrom(y, x.before.id, labelFor(x), newId),
    (y: InstanceDesign) => {
      const owner = y.definitions.find((z) => z.id === x.definition.id)!;
      const known = new Set(owner.revisions.flatMap((r) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)])));
      const own = (id: string) => (known.has(id) ? id : '');
      return editDefinition(y, owner.revisions[owner.revisions.length - 1].id, (): DefinitionContent => {
        const { id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _from, ...content } = structuredClone(x.after);
        return { ...content, encodings: content.encodings.map((e) => ({ ...e, id: own(e.id), frames: e.frames.map((f) => ({ ...f, id: own(f.id) })) })) };
      }, newId);
    },
  ])])(d, newId);
