import type { Project, Role } from '../../core/model/types';
import { withRecordsOf } from './connections';
import { forReading, publish, subscribe, unsubscribe, type RoleCellId } from './designEdits';
import { routeChanges } from './interfaces';
import { deviceById, devicesWith, messageById } from './lookup';
import { carrierBuses, list, plural, publishersOf, roleOf, subscribersOf } from './routing';
import { whyNot } from './subscribeGuard';

/**
 * Setting who publishes and who subscribes. A role is a logical decision: it is
 * allowed before any hardware can carry it, and it never wires anything.
 */

export const ROLES: { value: Role; label: string }[] = [{ value: '', label: 'None' }, { value: 'P', label: 'Publish' }, { value: 'S', label: 'Receive' }];
export const roleLabel = (role: Role) => ROLES.find((r) => r.value === role)!.label;

export type { RoleCellId };
export const cellKey = (c: RoleCellId) => `${c.messageId}/${c.device}`;

const withRoles = (p: Project, cells: RoleCellId[], role: Role): Project => (role === 'P' ? publish : role === 'S' ? subscribe : unsubscribe)(p, cells);

/** The project with this role, or the same project when nothing changes. */
export const setRole = (p: Project, { messageId, device }: RoleCellId, role: Role): Project =>
  (roleOf(p, messageId, device) === role || !messageById(p, messageId) || !deviceById(p, device) ? p : withRoles(p, [{ messageId, device }], role));

/** What has to be known before this role is set. Empty when it takes nothing away and breaks no rule, so it needs no question. */
export function consequences(p: Project, { messageId, device }: RoleCellId, role: Role): string[] {
  const m = messageById(p, messageId);
  const was = roleOf(p, messageId, device);
  if (!m || was === role) return [];
  const out: string[] = [];
  const others = publishersOf(p, m).filter((d) => d !== device);
  const subscribers = subscribersOf(p, m).filter((d) => d !== device);
  if (was === 'P') {
    const buses = carrierBuses(p, messageId, device);
    out.push(`${device} no longer publishes ${m.name}${buses.length ? ` on ${list(buses)}` : ''}.`);
    if (!others.length) out.push(`It is the only publisher. ${m.name} then has none, and ${subscribers.length ? `${list(subscribers)} ${subscribers.length === 1 ? 'receives' : 'receive'} nothing.` : 'it has no receiver either.'}`);
  }
  if (was === 'S') {
    const buses = carrierBuses(p, messageId, device);
    out.push(buses.length ? `${device} no longer receives ${m.name}, which reaches it on ${list(buses)}.` : `${device} is no longer a receiver of ${m.name}. Nothing delivers it yet.`);
  }
  if (!out.length) return out;
  // The role is set on the project itself: a copy to calculate with is not to be edited.
  const one = (q: Project) => withRecordsOf(q, forReading(q, { messages: q.messages.filter((x) => x.id === messageId) }));
  for (const c of routeChanges(one(p), one(setRole(p, { messageId, device }, role)))) {
    if (c.receiver === device || (was === 'P' && !others.length)) continue;
    if (c.lost.length || c.gained.length) out.push(`${c.receiver} ${c.lost.length ? `no longer receives it on ${list(c.lost)}` : `also receives it on ${list(c.gained)}`}.`);
  }
  return out;
}

export interface BulkRow extends RoleCellId {
  name: string;
  before: Role;
  /** Undefined when the cell is changed. */
  why?: string;
  /** It has this role already, which is no refusal. */
  same?: boolean;
  /** Buses that carry it afterwards, for a cell that is changed to a role. */
  buses: string[];
  /** For a new receiver with a description: the inputs that are free for it, and the one it gets. */
  inputs?: { id: string; name: string }[];
  input?: string;
}

export interface BulkChange {
  /** One edit. The same project when nothing changes. */
  project: Project;
  rows: BulkRow[];
  changed: number;
  same: number;
  refused: number;
  /** Changed to a role that no wiring carries yet. */
  pending: number;
}

/** Sets one role on many cells. What would leave a message without a publisher, or with several, is refused: that is decided cell by cell, where the consequences are shown. `refused` holds, for each cell, why the interface of its LRU stands in the way. */
export function setRoles(p: Project, cells: RoleCellId[], role: Role, refused: (string | undefined)[] = []): BulkChange {
  const publishing = new Map<string, number>();
  if (role === 'P') for (const c of cells) publishing.set(c.messageId, (publishing.get(c.messageId) ?? 0) + 1);
  const rows = cells.map((c, i): BulkRow => {
    const m = messageById(p, c.messageId);
    const before = roleOf(p, c.messageId, c.device);
    const row = { ...c, name: m?.name ?? c.messageId, before, buses: [] };
    if (!m || !deviceById(p, c.device)) return { ...row, why: `The ${m ? 'device' : 'message'} no longer exists.` };
    if (before === role) return { ...row, same: true, why: 'It has this role already.' };
    const pubs = devicesWith(p, m.id, 'P').map((d) => d.id);
    if (before === 'P' && pubs.length === 1) return { ...row, why: 'It is the only publisher of this message. Change it by itself.' };
    if (role === 'P' && pubs.length) return { ...row, why: `${list(pubs)} ${pubs.length === 1 ? 'publishes' : 'publish'} this message already. A message needs exactly one publisher.` };
    if (role === 'P' && publishing.get(m.id)! > 1) return { ...row, why: `${plural(publishing.get(m.id)!, 'LRU')} would publish this message. Select one.` };
    const barred = role === 'S' ? whyNot(p, m.id, c.device) : undefined;
    if (barred !== undefined) return { ...row, why: barred };
    return refused[i] === undefined ? row : { ...row, why: refused[i] };
  });
  // Several publishers can be reduced to one, but not to none at once.
  if (role !== 'P') {
    for (const id of new Set(rows.filter((r) => !r.why && r.before === 'P').map((r) => r.messageId))) {
      const going = rows.filter((r) => !r.why && r.messageId === id && r.before === 'P');
      if (going.length === devicesWith(p, id, 'P').length) for (const r of going) r.why = 'This would leave the message without a publisher. Keep one of them.';
    }
  }
  const project = withRoles(p, rows.filter((r) => !r.why), role);
  if (role) for (const r of rows) if (!r.why) r.buses = carrierBuses(project, r.messageId, r.device);
  const doing = rows.filter((r) => !r.why);
  const same = rows.filter((r) => r.same).length;
  return { project, rows, changed: doing.length, same, refused: rows.length - doing.length - same, pending: role ? doing.filter((r) => !r.buses.length).length : 0 };
}
