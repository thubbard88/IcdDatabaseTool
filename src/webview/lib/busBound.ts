import type { Bus, Frame, Project } from '../model/types';
import { frameGap, invalidInputs } from './busLoad';
import { addressProblem, frameAddress, parseAddress } from './frames';
import { invalidInput, isPositive } from './inputFaults';
import { delayRule, notAssessed, sendMs, wireParts, withBusTypes } from './protocols';
import { realizationsOn } from './routing';

/**
 * The longest a frame can take from being queued to being fully received.
 *
 * On CAN and CAN FD, when every frame's priority is known, this is the response-time
 * analysis of Davis, Burns, Bril and Lukkien (2007): one lower-priority frame
 * already on the bus, plus every higher-priority frame as often as it can
 * recur while this one waits, with release jitter. On FlexRay the schedule
 * gives it: see protocols/flexray.ts. Elsewhere the order of frames is not in
 * the data, so there is no bound unless the frame is alone. A bound also needs
 * the true frame length, so there is none where a frame ID contradicts the bus
 * settings, or where a setting or a payload size is not known. A number that
 * cannot be right, such as a negative jitter, leaves no figure at all, for its
 * own frame and for every frame that shares the bus with it.
 */
export type BusBound =
  | { status: 'bounded'; ms: number }
  /** `invalid`: because of a number that cannot be used, so no estimate may stand in either. */
  | { status: 'unknown'; reason: string; invalid?: true }
  | { status: 'overload'; reason: string };

export interface PeriodicFrame {
  id: string;
  /** Lower goes first. */
  priority: number;
  /** Time on the wire. */
  sendMs: number;
  periodMs: number;
  jitterMs?: number;
}

const MAX_STEPS = 10_000;

/** Response time of one frame among periodic frames with fixed priorities and no preemption. */
export function responseTime(frames: PeriodicFrame[], id: string, bitMs: number): BusBound {
  const m = frames.find((f) => f.id === id);
  if (!m) return { status: 'unknown', reason: 'The frame is not on this bus.' };
  const bad = frames.find((f) => !isPositive(f.sendMs) || !isPositive(f.periodMs) || !((f.jitterMs ?? 0) >= 0) || !Number.isFinite(f.jitterMs ?? 0) || Number.isNaN(f.priority));
  if (bad) return { status: 'unknown', invalid: true, reason: `Invalid input: the priority, length, period or jitter of ${bad.id} is not a usable number.` };
  const higher = frames.filter((f) => f !== m && f.priority <= m.priority);
  const blocking = Math.max(0, ...frames.filter((f) => f.priority > m.priority).map((f) => f.sendMs));
  const jitter = (f: PeriodicFrame) => f.jitterMs ?? 0;
  const load = [...higher, m].reduce((sum, f) => sum + f.sendMs / f.periodMs, 0);
  if (load >= 1) return { status: 'overload', reason: `Frames at this priority and above need ${(load * 100).toFixed(0)}% of the bus, so the wait has no limit.` };
  // Rounding can put an exact multiple a hair above it.
  const ceil = (x: number) => Math.ceil(x - 1e-9);
  const solve = (from: number, next: (t: number) => number): number | undefined => {
    let t = from;
    for (let i = 0; i < MAX_STEPS; i++) {
      const n = next(t);
      if (Math.abs(n - t) < 1e-9) return n;
      t = n;
    }
    return undefined;
  };
  const never: BusBound = { status: 'overload', reason: 'The analysis did not settle, so no bound can be given.' };
  const busy = solve(m.sendMs, (t) => blocking + [...higher, m].reduce((sum, f) => sum + Math.max(1, ceil((t + jitter(f)) / f.periodMs)) * f.sendMs, 0));
  if (busy === undefined) return never;
  let worst = 0;
  for (let q = 0; q < Math.max(1, ceil((busy + jitter(m)) / m.periodMs)); q++) {
    const own = blocking + q * m.sendMs;
    // A frame released within one bit time of this one starting still goes first.
    const wait = solve(own, (t) => own + higher.reduce((sum, f) => sum + ceil((t + jitter(f) + bitMs) / f.periodMs) * f.sendMs, 0));
    if (wait === undefined) return never;
    worst = Math.max(worst, jitter(m) + wait - q * m.periodMs + m.sendMs);
  }
  return { status: 'bounded', ms: worst };
}

/** Bounds for every frame on a bus, by frame ID. */
export function busBounds(p: Project, bus: Bus): Map<string, BusBound> {
  return withBusTypes(p.busTypes, () => boundsOn(p, bus));
}

/** The frames with a number that cannot be used, and which. */
const invalidBounds = (bus: Bus, frames: Frame[]) => new Map(frames.flatMap((f): [string, BusBound][] => {
  const [bad] = invalidInputs(bus, f);
  return bad ? [[f.id, { status: 'unknown', invalid: true, reason: `${invalidInput(bad)}.` }]] : [];
}));

function boundsOn(p: Project, bus: Bus): Map<string, BusBound> {
  const on = realizationsOn(p, bus.name);
  const frames: Frame[] = on.flatMap((r) => r.frames);
  const all = (b: BusBound) => new Map(frames.map((f) => [f.id, b]));
  const unknown = (reason: string) => all({ status: 'unknown', reason });
  const why = notAssessed(bus);
  if (why) return unknown(`${why}.`);
  const delay = delayRule(bus.protocol);
  if (delay.status !== 'known') return unknown(delay.reason);
  const faults = invalidBounds(bus, frames);
  // In a schedule each frame has its own place, so it is held up by no other.
  if (delay.value.kind === 'schedule') return new Map([...delay.value.bounds(bus, frames), ...faults]);
  const [first] = faults.values();
  if (first) return new Map(frames.map((f) => [f.id, faults.get(f.id) ?? first]));

  const ms = new Map(frames.map((f) => [f.id, sendMs(bus, [f])]));
  const unsized = frames.find((f) => Number.isNaN(ms.get(f.id)));
  if (unsized) { const a = wireParts(bus, unsized); return unknown(a.status === 'known' ? `${bus.name} has no bit rate.` : a.reason); }
  const load = frames.reduce((sum, f) => sum + (ms.get(f.id)! * f.rateHz) / 1000, 0);
  if (load >= 1) return all({ status: 'overload', reason: `The bus is asked to carry ${(load * 100).toFixed(0)}% of its capacity.` });
  // After the overload, which the frames that are known are enough to show.
  if (on.some((r) => r.frames.some((f) => frameGap(p, bus, r, f)))) return unknown(`A frame on ${bus.name} has no payload size, so the time it takes is not known.`);
  const idOf = (f: Frame) => frameAddress(bus, f);
  if (delay.value.kind === 'priority') {
    // An ID the settings do not allow puts the length of the frame in doubt.
    const misfit = frames.map(idOf).find((id) => parseAddress(id) !== undefined && addressProblem(bus, id));
    if (misfit) return unknown(`The frame lengths on ${bus.name} are not certain. ${addressProblem(bus, misfit)}`);
  }
  if (frames.length === 1) return all({ status: 'bounded', ms: ms.get(frames[0].id)! + (frames[0].jitterMs ?? 0) });
  if (delay.value.kind === 'unknown') return unknown(delay.value.reason(bus));
  const priority = (f: Frame) => f.priority ?? parseAddress(idOf(f));
  const missing = frames.filter((f) => priority(f) === undefined);
  if (missing.length) return unknown(`${missing.length} of ${frames.length} frames on ${bus.name} have no frame ID, so their priority is unknown.`);
  if (new Set(frames.map(priority)).size < frames.length) return unknown(`Two frames on ${bus.name} have the same priority.`);
  const set = frames.map((f): PeriodicFrame => ({ id: f.id, priority: priority(f)!, sendMs: ms.get(f.id)!, periodMs: 1000 / f.rateHz, jitterMs: f.jitterMs }));
  // Frames compete for the bus at its bit rate, also where their data goes faster.
  return new Map(frames.map((f) => [f.id, responseTime(set, f.id, 1000 / bus.bitRate!)]));
}
