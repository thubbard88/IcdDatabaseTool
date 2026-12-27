import type { Message, Project } from '../../core/model/types';
import { publishersOf, realizationsOf, signalById, subscribersOf } from '../../core/routing';

/** What a message can be found by: name, ID, buses, publisher, subscribers and signals. Example realizations are left out, as in routing. */
export function searchText(p: Project, m: Message): string {
  return [
    m.name, m.id, ...realizationsOf(p, m.id).map((r) => r.bus), ...publishersOf(p, m), ...subscribersOf(p, m),
    ...m.signalIds.flatMap((id) => [id, signalById(p, id)?.name ?? '']),
  ].join('\n').toLowerCase();
}

/** Messages that hold every word typed, in project order. All of them when nothing is typed. */
export function findMessages(p: Project, text: string): Message[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return p.messages;
  return p.messages.filter((m) => {
    const hay = searchText(p, m);
    return words.every((w) => hay.includes(w));
  });
}
