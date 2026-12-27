import { recordsBehind } from '../../../storage/records';
import type { Project } from '../../../core/model/types';
import { shelve, unshelve } from '../designEdits';
import { isBare, waitingOf } from '../descriptions/waiting';
import { numberOf } from '../instances/form';
import { plainName } from '../newSignal';
import type { SheetKey } from './columns';
import type { FileRow } from './mapping';
import type { Planner } from './planner';

/**
 * A file can define a message and say nothing of who sends it, as the sheet of a supplier does. As the message of an LRU
 * that would be an error in Checks which nothing on a description can take away. So it is kept as a message definition,
 * and the description that sends it takes it in Add word or Add frame (issue 381).
 */

/** A message that is kept so, and how many signals it has. */
export interface KeptMessage { name: string; signals: number }

const NAMED: [SheetKey, string[]][] = [['messages', ['id', 'name']], ['requirements', ['of']], ...(['members', 'routing', 'transmissions', 'frames', 'fields', 'channels'] as const).map((s): [SheetKey, string[]] => [s, ['messageId', 'message']])];

/** What a row says its message is: its name or ID, as the file has them. */
const saidIn = (pl: Planner, r: FileRow, keys: string[]) => keys.flatMap((k) => { const text = pl.text(r, k); return text === undefined ? [] : [plainName(text)]; });

/** Makes messages again of those that were kept so before and that the file speaks of. The rows then go on with them, and make no second one of the name. */
export function bringBackUnsent(pl: Planner): void {
  const d = recordsBehind(pl.q);
  // One that is a message already, as from an import of before, is found as it is. A second one would make its name mean two.
  const there = new Set(d.messages.map((m) => m.definition));
  const waiting = waitingOf(d).filter((r) => !d.definitions.find((x) => x.revisions.includes(r))!.revisions.some((x) => there.has(x.id)));
  if (!waiting.length) return;
  const said = new Set(NAMED.flatMap(([sheet, keys]) => pl.all(sheet).flatMap((r) => saidIn(pl, r, keys))));
  // A row that names its definition says itself which one it means.
  const own = new Set(pl.all('messages').flatMap((r) => (r.cells.has('definition') ? [plainName(pl.text(r, 'name') ?? '')] : [])));
  const back = waiting.flatMap((r) => {
    const like = `ICD-MSG-${numberOf(r.id, 'ICD-DEF-').replace(/-R\d+$/, '')}`;
    if (own.has(plainName(r.name)) || !(said.has(plainName(r.name)) || said.has(plainName(like)))) return [];
    const id = pl.used.has(like) ? pl.fresh('message') : like;
    pl.used.add(id);
    return [{ id, definition: r.id }];
  });
  if (back.length) pl.q = unshelve(pl.q, back);
}

/** Kept messages that a description of the project has by that name already, each with the description. A second one would wait for ever. */
export function describedBefore(base: Project, kept: KeptMessage[]): Map<string, string> {
  const d = recordsBehind(base);
  const names = new Map(d.definitions.flatMap((x) => x.revisions.map((r) => [r.id, plainName(r.name)] as const)));
  // Beside a message of an LRU it was chosen to be another one, or matched to that.
  const sent = new Set(base.messages.map((m) => plainName(m.name)));
  const wanted = new Set(kept.map((x) => plainName(x.name)).filter((x) => !sent.has(x)));
  const out = new Map<string, string>();
  for (const r of d.interfaces.flatMap((x) => x.revisions)) for (const id of [...r.outputs.map((o) => o.definition), ...r.inputs.flatMap((i) => i.accepts)]) {
    const name = names.get(id);
    if (name !== undefined && wanted.has(name)) out.set(name, r.name);
  }
  return out;
}

/** Leaves out the rows about such messages, and says so on each. */
export function leaveDescribed(pl: Planner, described: ReadonlyMap<string, string>): void {
  // What the file calls each: the name, and an ID that stands beside it.
  const called = new Map(described);
  for (const r of pl.all('messages')) { const by = described.get(plainName(pl.text(r, 'name') ?? '')); if (by !== undefined) for (const x of saidIn(pl, r, ['id'])) called.set(x, by); }
  // A requirement can be of a signal with that name. One of such a message finds none.
  for (const [sheet, keys] of NAMED) if (sheet !== 'requirements') for (const r of pl.all(sheet)) {
    const by = saidIn(pl, r, keys).flatMap((x) => called.get(x) ?? [])[0];
    if (by !== undefined) pl.barred.set(r.key, `The description ${by} has this message already, and the file does not say which LRU sends it. It stays as it is there. Change it in the description.`);
  }
}

/** The outcome without the new messages that nobody sends or reads and that are on no bus. Their definitions stay. */
export function withoutUnsent(base: Project, q: Project): { project: Project; ids: Set<string>; kept: KeptMessage[] } {
  const old = new Set(base.messages.map((m) => m.id));
  const d = recordsBehind(q);
  const ids = new Set(d.messages.flatMap((m) => (!old.has(m.id) && isBare(d, m) ? [m.id] : [])));
  return { project: ids.size ? shelve(q, ids) : q, ids, kept: q.messages.filter((m) => ids.has(m.id)).map((m) => ({ name: m.name, signals: m.signalIds.length })) };
}

export const UNSENT = 'The file does not say which LRU sends it. It is kept as a message definition, and the description that sends it takes it in Add word or Add frame.';
