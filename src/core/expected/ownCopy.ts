import type { DefinitionContent, DefinitionRevision, Edited, InstanceDesign, InterfaceRevision, NewId } from '../instances/types';
import { edit } from '../instances/edit';
import { addDefinition } from '../instances/revisions';
import { canonical } from '../sha256';
import { deviceName } from '../instances/values';
import { titled } from './title';
import { copyName, replacedSignals } from './wireChanges';

/**
 * A working definition can be what one unit sends and what another expects. An edit that is meant for the sender then
 * changes the expectation too, and nothing would tell the two apart any more. So the preview says it first, and the
 * sender can have a definition of its own (issue 370).
 */
export interface AlsoExpected { before: DefinitionRevision; after: DefinitionRevision; /** The descriptions that expect it. */ by: string[] }

const onWire = (r: DefinitionRevision) => canonical({ signals: r.signalIds, encodings: r.encodings });

/**
 * The working revisions that an edit changes, that somebody sends, and that an input of another description expects. Not
 * where a signal is replaced: with a copy the receivers would wait for the retired one, so there is nothing to choose.
 */
export function alsoExpected(before: InstanceDesign, after: InstanceDesign): AlsoExpected[] {
  if (before.definitions === after.definitions) return [];
  const now = new Map(after.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  const replaced = replacedSignals(before, after);
  return before.definitions.flatMap((x) => x.revisions).flatMap((r) => {
    const is = now.get(r.id);
    if (r.signalIds.some((id) => replaced.has(id))) return [];
    if (!is || is === r || r.state === 'released' || onWire(r) === onWire(is)) return [];
    const senders = before.interfaces.filter((x) => x.revisions.some((y) => y.outputs.some((o) => o.definition === r.id)));
    if (!senders.length && !before.messages.some((m) => m.definition === r.id)) return [];
    const by = before.interfaces.filter((x) => !senders.includes(x)).flatMap((x) => { const y = [...x.revisions].reverse().find((z) => z.inputs.some((i) => i.accepts.includes(r.id))); return y ? [titled(before, y)] : []; });
    return by.length ? [{ before: r, after: is, by: [...new Set(by)] }] : [];
  });
}

/** The descriptions that a change of a working revision is for too: several that send it, and those that expect what none sends. */
export function describedIn(before: InstanceDesign, after: InstanceDesign): { name: string; by: string[] }[] {
  if (before.definitions === after.definitions) return [];
  const now = new Map(after.definitions.flatMap((x) => x.revisions.map((r) => [r.id, r] as const)));
  return before.definitions.flatMap((x) => x.revisions).flatMap((r) => {
    const is = now.get(r.id);
    if (!is || is === r || onWire(r) === onWire(is)) return [];
    const naming = (has: (y: InterfaceRevision) => boolean) => [...new Set(before.interfaces.flatMap((x) => { const y = [...x.revisions].reverse().find(has); return y ? [titled(before, y)] : []; }))];
    const senders = naming((y) => y.outputs.some((o) => o.definition === r.id));
    const by = senders.length ? (senders.length > 1 ? senders : []) : naming((y) => y.inputs.some((i) => i.accepts.includes(r.id)));
    return by.length ? [{ name: `${r.name} ${r.label}`, by }] : [];
  });
}

const contentOf = ({ id: _i, label: _l, state: _s, released: _r, basedOn: _b, origin: _o, ...content }: DefinitionRevision): DefinitionContent => structuredClone(content);

/** Gives those who send it a definition with the change, and leaves the one that others expect as it was. */
function apart(d: InstanceDesign, x: AlsoExpected, newId: NewId): Edited {
  const content = contentOf(x.after);
  const senders = [...new Set(d.messages.filter((m) => m.definition === x.before.id && m.publisher).map((m) => deviceName(d, m.publisher!)))];
  const by = d.interfaces.flatMap((y) => y.revisions).find((y) => y.outputs.some((o) => o.definition === x.before.id));
  const made = addDefinition(d, { ...content, name: copyName(d, x.after, senders.length === 1 ? senders[0] : by ? titled(d, by) : ''), encodings: content.encodings.map((e) => ({ ...e, id: '', frames: e.frames.map((f) => ({ ...f, id: '' })) })) }, x.after.label, newId);
  if (made.problems.length) return made;
  const copy = made.design.definitions.at(-1)!.revisions[0];
  const ids = new Map(x.after.encodings.flatMap((e, i) => [[e.id, copy.encodings[i].id] as const, ...e.frames.map((f, k) => [f.id, copy.encodings[i].frames[k].id] as const)]));
  return edit(made.design, (next) => {
    for (const owner of next.definitions) owner.revisions = owner.revisions.map((r) => (r.id === x.before.id ? structuredClone(x.before) : r));
    for (const o of next.interfaces.flatMap((y) => y.revisions).flatMap((r) => r.outputs)) {
      if (o.definition === x.before.id) Object.assign(o, { definition: copy.id, encodings: o.encodings.map((id) => ids.get(id) ?? id) });
    }
    const sent = new Set<string>();
    for (const m of next.messages) if (m.definition === x.before.id) { m.definition = copy.id; sent.add(m.id); }
    for (const r of next.realizations) {
      if (!sent.has(r.messageId)) continue;
      if (r.encodingId !== undefined) r.encodingId = ids.get(r.encodingId) ?? r.encodingId;
      for (const f of r.frames) if (f.of !== undefined) f.of = ids.get(f.of) ?? f.of;
    }
  });
}

/** The same edit, for the sender alone. */
export const forSenderOnly = (work: (d: InstanceDesign, newId: NewId) => Edited) => (d: InstanceDesign, newId: NewId): Edited => {
  let done = work(d, newId);
  if (done.problems.length) return done;
  for (const x of alsoExpected(d, done.design)) {
    const next = apart(done.design, x, newId);
    if (next.problems.length) return { design: d, problems: next.problems, notes: [] };
    done = { ...next, notes: [...done.notes, ...next.notes] };
  }
  return done;
};
