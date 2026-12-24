import type { Frame, Message, Project, Realization } from '../model/types';
import { frameName, frameSignals } from './frames';
import { busByName, carrierBuses, messageById, realizationsOf, signalById, subscribersOf } from './routing';

/** Taking a message off a bus, or one frame out of a realization, and what goes with it. */

const without = (p: Project, r: Realization, frame?: Frame): Project => ({
  ...p,
  realizations: frame ? p.realizations.map((x) => (x === r ? { ...r, frames: remaining(p, r, frame) } : x)) : p.realizations.filter((x) => x !== r),
});

/**
 * The frames left once one is gone. An only frame that lists no signals is
 * taken to carry the whole message, so the last one left has to say what it
 * carries: otherwise it would seem to take over the removed frame's signals.
 */
function remaining(p: Project, r: Realization, frame: Frame): Frame[] {
  const left = r.frames.filter((f) => f !== frame);
  return left.length === 1 && !left[0].signalIds ? [{ ...left[0], signalIds: frameSignals(p, r, left[0]).signalIds }] : left;
}

/** Why a frame cannot be removed on its own, or undefined when it can. */
export function frameRemovalProblem(p: Project, r: Realization, frame: Frame): string | undefined {
  if (r.frames.length < 2) return 'It is the only frame. Remove the whole realization instead.';
  const left = r.frames.filter((f) => f !== frame);
  if (left.length === 1 && frameSignals(p, r, left[0]).ambiguous) {
    return `Only ${frameName(busByName(p, r.bus), left[0]) || left[0].id} would be left, and the data does not say which signals it carries. Remove the whole realization instead.`;
  }
  return undefined;
}

const find = (p: Project, realizationId: string, frameId?: string) => {
  const realization = p.realizations.find((r) => r.id === realizationId);
  const frame = frameId === undefined ? undefined : realization?.frames.find((f) => f.id === frameId);
  return realization && (frameId === undefined || frame) ? { realization, frame } : undefined;
};

/** Removes a realization, or one of its frames, and keeps a note of the IDs so that they are not given out again. */
export function remove(p: Project, realizationId: string, frameId?: string): Project {
  const at = find(p, realizationId, frameId);
  if (!at || (at.frame && frameRemovalProblem(p, at.realization, at.frame))) return p;
  const { realization: r, frame } = at;
  const what = `${messageById(p, r.messageId)?.name ?? r.messageId} on ${r.bus}`;
  const ids = frame ? [frame.id] : [r.id, ...r.frames.map((f) => f.id)];
  return { ...without(p, r, frame), removedIds: { ...p.removedIds, ...Object.fromEntries(ids.map((id) => [id, what])) } };
}

export interface Removal {
  realization: Realization;
  /** Set when only this frame goes. */
  frame?: Frame;
  message?: Message;
  frames: Frame[];
  /** Why it cannot be done. */
  problem?: string;
  /** Receivers that no bus brings the message to any more. */
  lose: string[];
  /** Receivers that still get the message, but not these signals. */
  partly: { device: string; signals: string[] }[];
  /** Receivers that still get all of it, and over which buses. */
  keep: { device: string; buses: string[] }[];
  /** Names of the signals that no realization of the message carries any more. */
  dropped: string[];
  /** Frames that do not say which signals they carry, so what is lost with them is not known. */
  unstated: string[];
}

/** What removing it would do, worked out by comparing the project with and without it. */
export function removalOf(p: Project, realizationId: string, frameId?: string): Removal | undefined {
  const at = find(p, realizationId, frameId);
  if (!at) return undefined;
  const { realization: r, frame } = at;
  const message = messageById(p, r.messageId);
  const frames = frame ? [frame] : r.frames;
  const out: Removal = {
    realization: r, frame, message, frames, problem: frame && frameRemovalProblem(p, r, frame), lose: [], partly: [], keep: [], dropped: [],
    unstated: frames.filter((f) => frameSignals(p, r, f).ambiguous).map((f) => f.id),
  };
  // An example delivers nothing, so nobody loses anything with it.
  if (!message || r.example || out.problem) return out;
  const after = without(p, r, frame);
  const carried = (q: Project, buses?: string[]) =>
    new Set(realizationsOf(q, message.id).filter((x) => !buses || buses.includes(x.bus)).flatMap((x) => x.frames.flatMap((f) => frameSignals(q, x, f).signalIds)));
  const names = (before: Set<string>, now: Set<string>) => [...before].filter((id) => !now.has(id)).map((id) => signalById(p, id)?.name ?? id);
  out.dropped = names(carried(p), carried(after));
  for (const device of subscribersOf(p, message)) {
    const before = carrierBuses(p, message.id, device);
    if (!before.includes(r.bus)) continue;
    const now = carrierBuses(after, message.id, device);
    const signals = names(carried(p, before), carried(after, now));
    if (!now.length) out.lose.push(device);
    else if (signals.length) out.partly.push({ device, signals });
    else out.keep.push({ device, buses: now });
  }
  return out;
}
