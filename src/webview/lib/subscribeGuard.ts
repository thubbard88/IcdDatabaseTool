import { keptDesign, recordsBehind } from '../../storage/records';
import type { Device, Project } from '../../core/model/types';
import { carried } from './bindings/follow';
import { publish, unsubscribe, type RoleCellId } from './designEdits';
import { editRecords } from './editRecords';
import { availability, type Reason } from './eligibility';
import { isMismatch, type WireRow } from './expected/compare';
import { inputsOnScreen } from './expected/shown';
import { verdictIn } from './expected/source';
import type { Subscription } from './instances/types';
import { deviceById, devicesWith, messageById, realizationsOf, signalById } from './lookup';
import { layoutSignals } from './onWire';
import { withBusTypes } from '../../core/protocols';
import { list } from './routing';

/**
 * The guard on subscriptions: one is made only where the message is available to the LRU (lib/eligibility.ts). The store
 * asks it of every edit, so no screen can go round it. It looks only at subscriptions that an edit makes. One that is
 * there stays, also when it is no longer available, its LRU is replaced or renamed, or another state of the project is opened.
 */

/** A subscription that was not made, and why. */
export interface LeftOut extends RoleCellId {
  /** Message.name. */
  name: string;
  /** The reasons, as sentences. */
  why: string;
}

/**
 * Whether an input can still take the message, whatever is known to differ now. Signals that no frame carries yet can get
 * a place, also in a new frame, and the frame that takes them can get another rate and length. Each revision is asked
 * about by itself, as the nearest one now need not be the one that fits then.
 */
function mayFit(p: Project, messageId: string, device: string): boolean {
  const revisions = new Map(p.records?.definitions.flatMap((d) => d.revisions).map((r) => [r.id, r]));
  const d = deviceById(p, device);
  if (!d) return false;
  const sent = messageById(p, messageId)?.signalIds ?? [];
  const placed = new Set(realizationsOf(p, messageId).flatMap((r) => r.frames.flatMap((f) => [...(f.signalIds ?? []), ...layoutSignals(f.layout)])));
  const open = new Set(sent.filter((id) => !placed.has(id)).map((id) => signalById(p, id)?.name ?? id));
  const mends = (x: WireRow) => open.size > 0 && (x.field === 'rate' || x.field === 'length' || x.field === 'frame' || (x.field === 'signal' && open.has(x.about)));
  const buses = new Set(d.ports.map((x) => x.bus));
  return inputsOnScreen(p, d).some((i) => i.accepts.some((id) => revisions.get(id)?.signalIds.some((s) => sent.includes(s))
    // What is sent on a bus that the LRU is not on does not come to it, so the frames for it are still to be made.
    && verdictIn(p, { ...i, id: `${i.id} ${id}`, accepts: [id] }, d, messageId).paths.every((x) => !buses.has(x.bus.name) || !x.compared.rows.some((y) => isMismatch(y) && !mends(y)))));
}
/** Whether a reason can still go once the message has its frames. The path itself is judged by the routes. */
function mayGo(p: Project, messageId: string, device: string, x: Reason): boolean {
  if (x.kind === 'connection') return true;
  if (x.kind === 'incomplete') return !!x.missing?.every((m) => m.layer === 'physical' || m.field === 'rate' || m.field === 'resolution');
  return x.kind === 'revision' && mayFit(p, messageId, device);
}

const said = (x: Reason) => (x.kind === 'incomplete' ? `It is not completely defined. ${x.text}` : x.text);

/** Why this LRU cannot subscribe to the message, or undefined when it can. */
export function whyNot(p: Project, messageId: string, device: string): string | undefined {
  // What is not there is refused by the edits themselves.
  if (!messageById(p, messageId) || !deviceById(p, device)) return undefined;
  const got = availability(p, device, messageId);
  return got.available ? undefined : got.reasons.map(said).join(' ');
}

export const refusal = (x: Pick<LeftOut, 'device' | 'name' | 'why'>): string => `${x.device} cannot be a receiver of ${x.name}. ${x.why}`;

/** What an import calls these, among what it does not take from the file. */
export const NOT_SUBSCRIBED = 'Subscriptions that cannot be made';

const uidOf = (d: Device) => d.uid ?? d.id;

/** The subscriptions of `after` that `before` does not have, whatever their messages are like. */
function made(before: Project, after: Project): RoleCellId[] {
  if (before.roles === after.roles) return [];
  const was = new Map(before.devices.map((d) => [uidOf(d), d.id]));
  const now = new Map(after.devices.map((d) => [d.id, uidOf(d)]));
  // A new LRU that takes the place of another in one edit has the subscriptions of that one, which is gone.
  const there = new Set(now.values());
  const gone = before.devices.filter((d) => !there.has(uidOf(d))).map((d) => d.id);
  return Object.entries(after.roles).flatMap(([messageId, row]) => {
    const old = before.roles[messageId];
    if (row === old) return [];
    return Object.keys(row).filter((device) => {
      if (row[device] !== 'S' || old?.[device] === 'S') return false;
      const uid = now.get(device) ?? device;
      return was.has(uid) ? old?.[was.get(uid)!] !== 'S' : !gone.some((d) => old?.[d] === 'S');
    }).map((device) => ({ messageId, device }));
  });
}

/**
 * The same question as `newUnavailable`, before the message has its frames: only what no frame can mend is told. So a
 * guided workflow says who cannot be a receiver where the receivers are checked, and not first in its review.
 */
export function barredReceivers(before: Project, after: Project): LeftOut[] {
  return withBusTypes(after.busTypes, () => made(before, after).flatMap((x) => {
    const m = messageById(after, x.messageId);
    if (!m || !deviceById(after, x.device)) return [];
    const stays = availability(after, x.device, x.messageId).reasons.filter((r) => !mayGo(after, x.messageId, x.device, r));
    return stays.length ? [{ ...x, name: m.name, why: stays.map(said).join(' ') }] : [];
  }));
}

/** Subscriptions that an edit makes to messages that are not available once it is done. */
export function newUnavailable(before: Project, after: Project): LeftOut[] {
  const fresh = made(before, after);
  if (!fresh.length) return [];
  return withBusTypes(after.busTypes, () => fresh.flatMap((x) => {
    const why = whyNot(after, x.messageId, x.device);
    return why === undefined ? [] : [{ ...x, name: messageById(after, x.messageId)!.name, why }];
  }));
}

/** Why the store does not take an edit. What was committed can come back, as when a change is discarded: that is no new subscription. */
export function subscribeRefused(before: Project, after: Project): string | undefined {
  const all = newUnavailable(before, after);
  if (!all.length) return undefined;
  const uids = new Map(after.devices.map((d) => [d.id, uidOf(d)]));
  const committed = new Set(after.committed ? keptDesign(after.committed).subscriptions.map((s) => `${s.messageId} ${s.device}`) : []);
  const [first, ...more] = all.filter((x) => !committed.has(`${x.messageId} ${uids.get(x.device)}`));
  if (!first) return undefined;
  return `${refusal(first)}${more.length ? ` The same is refused for ${list(more.map((x) => `${x.name} to ${x.device}`))}.` : ''} Nothing was changed.`;
}

/**
 * The project of an edit without the subscriptions it may not make, for an import, an installation or a guided
 * workflow, which make everything else. Where such a subscription took the place of another, that one stays.
 */
export function withoutUnavailable(before: Project, after: Project): { project: Project; left: LeftOut[] } {
  const left = newUnavailable(before, after);
  if (!left.length) return { project: after, left };
  const [was, is] = [recordsBehind(before), recordsBehind(after)];
  const uids = new Map(after.devices.map((d) => [d.id, uidOf(d)]));
  const there = new Set(is.subscriptions.map((s) => s.id));
  const messages = new Set(is.messages.map((m) => m.id));
  const back = new Map<string, Subscription>();
  for (const x of left) {
    const s = is.subscriptions.find((y) => y.messageId === x.messageId && y.device === uids.get(x.device));
    const old = s?.input === undefined ? undefined : was.subscriptions.find((y) => y.device === s.device && y.input === s.input && !there.has(y.id) && messages.has(y.messageId));
    if (s && old) back.set(s.id, old);
  }
  let project = unsubscribe(after, left);
  if (back.size) {
    const old = new Map([...back].map(([id, s]) => [id, s.id]));
    project = carried(editRecords(project, (d) => ({
      design: {
        ...d, subscriptions: [...d.subscriptions, ...back.values()],
        mappings: d.mappings.map((m) => (m.subscriptionId !== undefined && old.has(m.subscriptionId) ? { ...m, subscriptionId: old.get(m.subscriptionId)! } : m)),
      }, problems: [], notes: [],
    })).project, { subscriptions: old });
  }
  // An LRU that was to receive what it published itself goes on publishing it.
  const own = left.filter((x) => before.roles[x.messageId]?.[x.device] === 'P' && !devicesWith(project, x.messageId, 'P').length);
  return { project: own.length ? publish(project, own) : project, left };
}
