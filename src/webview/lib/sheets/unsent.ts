import { recordsBehind } from '../../../storage/records';
import type { Project } from '../../model/types';
import { shelve, unshelve } from '../designEdits';
import { isBare, waitingOf } from '../descriptions/waiting';
import { numberOf } from '../instances/form';
import { plainName } from '../newSignal';
import type { SheetKey } from './columns';
import type { Planner } from './planner';

/**
 * A file can define a message and say nothing of who sends it, as the sheet of a supplier does. As the message of an LRU
 * that would be an error in Checks which nothing on a description can take away. So it is kept as a message definition,
 * and the description that sends it takes it in Add word or Add frame (issue 381).
 */

/** A message that is kept so, and how many signals it has. */
export interface KeptMessage { name: string; signals: number }

const NAMED: [SheetKey, string[]][] = [['messages', ['id', 'name']], ['requirements', ['of']], ...(['members', 'routing', 'transmissions', 'frames', 'fields', 'channels'] as const).map((s): [SheetKey, string[]] => [s, ['messageId', 'message']])];

/** Makes messages again of those that were kept so before and that the file speaks of. The rows then go on with them, and make no second one of the name. */
export function bringBackUnsent(pl: Planner): void {
  const waiting = waitingOf(recordsBehind(pl.q));
  if (!waiting.length) return;
  const said = new Set(NAMED.flatMap(([sheet, keys]) => pl.all(sheet).flatMap((r) => keys.flatMap((k) => { const text = pl.text(r, k); return text === undefined ? [] : [plainName(text)]; }))));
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

/** The outcome without the new messages that nobody sends or reads and that are on no bus. Their definitions stay. */
export function withoutUnsent(base: Project, q: Project): { project: Project; ids: Set<string>; kept: KeptMessage[] } {
  const old = new Set(base.messages.map((m) => m.id));
  const d = recordsBehind(q);
  const ids = new Set(d.messages.flatMap((m) => (!old.has(m.id) && isBare(d, m) ? [m.id] : [])));
  return { project: ids.size ? shelve(q, ids) : q, ids, kept: q.messages.filter((m) => ids.has(m.id)).map((m) => ({ name: m.name, signals: m.signalIds.length })) };
}

export const UNSENT = 'The file does not say which LRU sends it. It is kept as a message definition, and the description that sends it takes it in Add word or Add frame.';
