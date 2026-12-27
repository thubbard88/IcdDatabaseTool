import type { Project } from '../model/types';
import { isMismatch } from './expected/compare';
import { differs, wireAt, type Wire } from './expected/shown';
import type { InterfaceInput } from './instances/types';
import { deviceById, devicesWith } from './lookup';
import { list, plural } from './routing';

/** For a need that no sender fits: the messages that come nearest, with what differs. It loosens nothing: none of them can be chosen. */

export interface Near {
  messageId: string;
  /** Message.name */
  message: string;
  /** Who sends it. */
  senders: string[];
  /** "1 difference (Scale)" and what is not known. */
  what: string;
  wire: Wire;
}

/** As many as are read at a glance. */
const MOST = 3;

function whatDiffers(w: Wire): string {
  const kinds = (rows: Wire['rows']) => list([...new Set(rows.map((x) => x.label))]);
  const [off, open] = [w.rows.filter(isMismatch), w.rows.filter((x) => !x.same && !isMismatch(x))];
  return [
    ...(off.length ? [`${plural(off.length, 'difference')} (${kinds(off)})`] : []),
    ...(open.length ? [`${plural(open.length, 'point')} that cannot be compared (${kinds(open)})`] : []),
  ].join(' and ');
}

/** The nearest first. Only a message that has a signal of what the need accepts can be compared. `not` is the source it has now. */
export function closestTo(p: Project, device: string, input: InterfaceInput, not?: string): Near[] {
  const me = deviceById(p, device);
  const revisions = p.records?.definitions.flatMap((d) => d.revisions).filter((r) => input.accepts.includes(r.id)) ?? [];
  const wanted = new Set(revisions.flatMap((r) => r.signalIds));
  const all = p.messages.flatMap((m) => {
    // Asked first, as a large aircraft has thousands of messages and few with these signals.
    if (!m.signalIds.some((id) => wanted.has(id))) return [];
    const senders = devicesWith(p, m.id, 'P').filter((x) => x !== me).map((x) => x.id);
    if (!senders.length || m.id === not) return [];
    const wire = wireAt(p, device, m.id, input.id);
    if (!differs(wire) || wire.accepted) return [];
    const off = wire.rows.filter(isMismatch).length;
    const open = wire.rows.filter((x) => !x.same).length - off;
    return [{ near: { messageId: m.id, message: m.name, senders, what: whatDiffers(wire), wire }, off, open, alike: wire.rows.length - off - open }];
  });
  all.sort((a, b) => a.off - b.off || a.open - b.open || b.alike - a.alike);
  // Channels of one kind differ alike: all of them, and no others.
  return all.filter((x) => x.off === all[0].off && x.open === all[0].open).slice(0, MOST).map((x) => x.near);
}
