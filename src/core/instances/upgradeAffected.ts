import { projectWith } from '../editRecords';
import type { Project } from '../model/types';
import { asideOf, bindingsInUse } from '../bindings/follow';
import { placeOf, type NameRecord } from '../bindings/paths';
import { touchedMessages } from './touched';
import type { InstanceDesign } from './types';
import { wiredReceivers } from './upgradeEnds';
import { deviceName } from './values';

/** What one row of an upgrade reaches: who receives what it sends and would change, and the names of values that go with that. */
export interface Affected { receivers: string[]; /** The names that go with that, and at how many LRUs they are. */ bindings: number; lrus: number }

/** Something that can be moved to another revision: an LRU with all it sends, or one message. */
export interface Movable { id: string; messages: string[]; /** Permanent ID, where what the LRU receives can change too. */ lru?: string }

/**
 * For each row, by its ID. `after` is a trial that moves all of them at once: it says which messages change, and which
 * names would be set aside. What of that belongs to one row is read from the project as it is. Without a trial, as where
 * it is refused, all that a row sends counts as changed. Names that are set aside already are not counted.
 */
export function affectedBy(d: InstanceDesign, p: Project, rows: readonly Movable[], after: InstanceDesign | undefined): Map<string, Affected> {
  const q = after && projectWith(p, after);
  const changed = q && touchedMessages(p, q);
  const messageOfFrame = new Map(p.realizations.flatMap((r) => [...r.frames, ...(r.channels ?? [])].map((x): [string, string] => [x.id, r.messageId])));
  const messageOfSource = new Map(d.subscriptions.map((s) => [s.id, s.messageId]));
  const idOf = new Map(p.devices.flatMap((x): [string, string][] => [[x.id, x.uid ?? x.id], [x.uid ?? x.id, x.uid ?? x.id]]));
  const signals = new Map(p.messages.map((m) => [m.id, m.signalIds]));
  const sentBy = new Map<string, string[]>();
  for (const m of d.messages) if (m.publisher !== undefined) sentBy.set(m.publisher, [...(sentBy.get(m.publisher) ?? []), m.id]);

  /** The messages that bring or take the value of a name. One without a path is for all of those it could be for. */
  const messagesOf = (b: NameRecord): string[] => {
    const place = placeOf(p, b);
    if (place.at === 'path') return [place.path.messageId];
    if (place.at === 'gone') return [];
    const found = [
      ...('choices' in place ? place.choices.map((x) => x.messageId) : []),
      ...('missing' in place ? place.missing ?? [] : []).flatMap((x) => messageOfFrame.get(x.frameId) ?? []),
    ];
    if (found.length) return found;
    const source = b.subscriptionId === undefined ? undefined : messageOfSource.get(b.subscriptionId);
    return source !== undefined ? [source] : b.subscriptionId !== undefined ? [] : (sentBy.get(idOf.get(b.device) ?? '') ?? []).filter((m) => b.signalId !== undefined && signals.get(m)?.includes(b.signalId));
  };
  const byMessage = new Map<string, Set<NameRecord>>();
  /** Those that an LRU has for what others send it, and that would be set aside. */
  const loses = new Map<string, NameRecord[]>();
  const lrus = new Set(rows.flatMap((x) => x.lru ?? []));
  for (const b of [...bindingsInUse(p), ...p.mappings] as NameRecord[]) {
    if (b.signalId === undefined) continue;
    const aside = asideOf(p, b);
    if (aside && aside.reason !== 'unassigned') continue;
    const of = messagesOf(b);
    for (const m of of) byMessage.set(m, (byMessage.get(m) ?? new Set()).add(b));
    const lru = idOf.get(b.device);
    if (q && lru !== undefined && lrus.has(lru) && !aside && !of.some((m) => changed!.has(m)) && asideOf(q, b)) loses.set(lru, [...(loses.get(lru) ?? []), b]);
  }

  const wired = after ? wiredReceivers(d, after, [...lrus]) : undefined;

  return new Map(rows.map(({ id, messages, lru }) => {
    const sent = new Set(messages.filter((m) => !changed || changed.has(m)));
    const names = new Set([...[...sent].flatMap((m) => [...(byMessage.get(m) ?? [])]), ...(lru === undefined ? [] : loses.get(lru) ?? [])]);
    return [id, { receivers: [...new Set([...d.subscriptions.filter((s) => sent.has(s.messageId)).map((s) => deviceName(d, s.device)), ...(lru === undefined ? [] : wired?.get(lru) ?? [])])], bindings: names.size, lrus: new Set([...names].map((b) => idOf.get(b.device) ?? b.device)).size }];
  }));
}
