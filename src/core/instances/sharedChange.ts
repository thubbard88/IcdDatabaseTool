import { merge } from '../diff';
import { overlaps, usage } from '../layout';
import { canonical } from '../sha256';
import { edit } from './edit';
import { nextLabel } from './labels';
import { editDefinition } from './revisions';
import { inTurn } from './sharedEdit';
import { list } from '../routing';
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

/** The newest revision that was made from this one, or from one that was. A working one can take the change. */
export function newerThan(x: DefinitionChange): DefinitionRevision | undefined {
  const line = new Set([x.before.id]);
  for (const r of x.definition.revisions) if (r.basedOn && line.has(r.basedOn)) line.add(r.id);
  const newer = x.definition.revisions.filter((r) => r.id !== x.before.id && line.has(r.id));
  return newer.filter((r) => r.state === 'working').at(-1) ?? newer.at(-1);
}

const contentOf = ({ id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _from, ...content }: DefinitionRevision): DefinitionContent => structuredClone(content);
/** Single values that the edit may replace where the revision in work has another one. */
const VALUES: Record<string, string> = { name: 'name', description: 'description', subsystemId: 'subsystem', rateHz: 'rate', address: 'frame ID', jitterMs: 'jitter' };
const partOf = (path: string[]) => (path.includes('layout') ? 'the layout' : path.includes('signalIds') ? 'the signals of a frame' : path.includes('payloadBytes') ? 'the size of a frame' : path[0] === 'encodings' ? 'the frames' : path[0] === 'requirements' ? 'the requirements' : path[0]);

export interface InWork {
  revision: DefinitionRevision;
  /** With the change in it, and with all else that it has. Absent where the two do not go together. */
  content?: DefinitionContent;
  /** It has all of the change already. */
  has: boolean;
  /** What it has another value for, which the edit replaces. */
  replaced: string[];
  /** What stands in the way. */
  why?: string;
}
/** What a refused change does to the revision that is in work after the released one. Only what the edit changed goes there. */
export function inWork(x: DefinitionChange): InWork | undefined {
  const revision = newerThan(x);
  if (revision?.state !== 'working') return undefined;
  const [base, own, there] = [x.before, x.after, revision].map(contentOf);
  // Both can have given the same ID to a part of their own.
  const old = new Set(base.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)]));
  const fresh = new Set<string>();
  const mark = (part: { id: string }) => { if (!old.has(part.id)) { part.id = `new ${part.id}`; fresh.add(part.id); } };
  for (const e of own.encodings) { e.frames.forEach(mark); mark(e); }
  // Lists of IDs take what the edit added and lose what it took out, whatever else is in them.
  const both = (a?: { signalIds?: string[] }, b?: { signalIds?: string[] }, c?: { signalIds?: string[] }) => {
    if (!a?.signalIds || !b?.signalIds || !c?.signalIds) return;
    const [was, is] = [a.signalIds, b.signalIds];
    b.signalIds = c.signalIds = [...c.signalIds.filter((id) => is.includes(id) || !was.includes(id)), ...is.filter((id) => !was.includes(id) && !c.signalIds!.includes(id))];
  };
  both(base, own, there);
  const framesOf = (c: DefinitionContent) => new Map(c.encodings.flatMap((e) => e.frames.map((f) => [f.id, f] as const)));
  const [a, b, c] = [base, own, there].map(framesOf);
  for (const [id, f] of a) both(f, b.get(id), c.get(id));

  const { conflicts } = merge(base, own, there);
  const hard = conflicts.filter((y) => !(y.path.at(-1)! in VALUES) || y.path.includes('layout') || y.local === undefined);
  const content = merge(base, own, there, Object.fromEntries(conflicts.map((y) => [y.path.join('/'), 'local' as const]))).merged;
  const wrong = content.encodings.flatMap((e) => e.frames.flatMap((f) => {
    if (!f.layout || !b.get(f.id)?.layout) return [];
    const [now, was] = [f.layout, [b.get(f.id)!.layout!, c.get(f.id)?.layout]];
    const known = (n: (l: typeof now) => number) => Math.max(...was.map((l) => (l ? n(l) : 0)));
    const clash = overlaps(now).length > known((l) => overlaps(l).length) ? overlaps(now).at(-1) : undefined;
    return clash ? [`${clash[0].name} and ${clash[1].name} would lie on each other`] : usage(now).outside > known((l) => usage(l).outside) ? ['the fields would not fit in the frame'] : [];
  }));
  const why = hard.length ? `it has a change of its own of ${list([...new Set(hard.map((y) => partOf(y.path)))])}` : wrong[0];
  for (const e of content.encodings) for (const part of [e, ...e.frames]) if (fresh.has(part.id)) part.id = '';
  const replaced = [...new Set(conflicts.map((y) => VALUES[y.path.at(-1)!]))];
  return why ? { revision, has: false, replaced: [], why } : { revision, content, has: canonical(content) === canonical(contentOf(revision)), replaced };
}

/** Puts each refused change into the revision that is in work, as it is by then. */
export const intoWorking = (changes: DefinitionChange[], from: InstanceDesign) => (d: InstanceDesign, newId: NewId): Edited =>
  inTurn([withNew(changes, from), ...changes.map((x) => (y: InstanceDesign): Edited => {
    const there = inWork({ ...x, definition: y.definitions.find((z) => z.id === x.definition.id) ?? x.definition });
    return there?.content ? editDefinition(y, there.revision.id, () => there.content!, newId) : { design: y, problems: [`${x.before.name} has no revision in work that can take the change.`], notes: [] };
  })])(d, newId);

/** Signals and subsystems that a changed revision names and that the refused edit was the first to make. */
const withNew = (changes: DefinitionChange[], from: InstanceDesign) => (d: InstanceDesign): Edited => edit(d, (next) => {
  const added = <T extends { id: string }>(all: T[], has: T[], named: (id: string) => boolean) => all.filter((x) => named(x.id) && !has.some((y) => y.id === x.id)).map((x) => structuredClone(x));
  next.signals.push(...added(from.signals, next.signals, (id) => changes.some((x) => x.after.signalIds.includes(id))));
  next.subsystems.push(...added(from.subsystems, next.subsystems, (id) => changes.some((x) => x.after.subsystemId === id)));
});

/** Makes a new working revision with each change that a released one refused. Nobody moves to it by that. `from` is the design as the refused edit left it. All in one edit, as an edit of many signals can ask for hundreds. */
export const intoNewRevisions = (changes: DefinitionChange[], from: InstanceDesign) => (d: InstanceDesign, newId: NewId): Edited =>
  inTurn([withNew(changes, from), (y) => edit(y, (next) => changes.flatMap((x): string[] => {
    const owner = next.definitions.find((z) => z.id === x.definition.id);
    const was = owner?.revisions.find((r) => r.id === x.before.id);
    if (!owner || !was) return [`There is no revision ${x.before.id}.`];
    const label = nextLabel(owner.revisions, was.label);
    const known = new Set(owner.revisions.flatMap((r) => r.encodings.flatMap((e) => [e.id, ...e.frames.map((f) => f.id)])));
    const content = contentOf(x.after);
    const id = newId('revision', owner.id);
    for (const e of content.encodings) if (!known.has(e.id)) e.id = newId('encoding', owner.id);
    for (const e of content.encodings) for (const f of e.frames) if (!known.has(f.id)) f.id = newId('encodingFrame', e.id);
    owner.revisions.push({ ...content, id, label, state: 'working', basedOn: was.id });
    return [];
  }))])(d, newId);
