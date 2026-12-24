import type { Bus, Frame, Project } from '../model/types';
import { frameBits, frameGap } from './busLoad';
import { addressProblem, frameAddress, parseAddress } from './frames';
import { isCanFd, notAssessed } from './framing';
import { realizationsOn } from './routing';

/**
 * The longest a frame can take from being queued to being fully received.
 *
 * On CAN, when every frame's priority is known, this is the response-time
 * analysis of Davis, Burns, Bril and Lukkien (2007): one lower-priority frame
 * already on the bus, plus every higher-priority frame as often as it can
 * recur while this one waits, with release jitter. Elsewhere the order of
 * frames is not in the data, so there is no bound unless the frame is alone.
 * A bound also needs the true frame length, so there is none for CAN FD, which
 * is not modelled, where a frame ID contradicts the bus settings, or where a
 * setting or a payload size is not known.
 */
export type BusBound =
  | { status: 'bounded'; ms: number }
  | { status: 'unknown'; reason: string }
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
  const out = new Map<string, BusBound>();
  const on = realizationsOn(p, bus.name);
  const frames: Frame[] = on.flatMap((r) => r.frames);
  const all = (b: BusBound) => { frames.forEach((f) => out.set(f.id, b)); return out; };
  const why = notAssessed(bus);
  if (why) return all({ status: 'unknown', reason: `${why}.` });
  if (frames.some((f) => !(f.rateHz > 0))) return all({ status: 'unknown', reason: 'A frame on this bus has no valid rate.' });
  const sendMs = (f: Frame) => (frameBits(bus, f) / bus.bitRate!) * 1000;
  const load = frames.reduce((sum, f) => sum + (sendMs(f) * f.rateHz) / 1000, 0);
  if (load >= 1) return all({ status: 'overload', reason: `The bus is asked to carry ${(load * 100).toFixed(0)}% of its capacity.` });
  // After the overload, which the frames that are known are enough to show.
  if (on.some((r) => r.frames.some((f) => frameGap(p, bus, r, f)))) return all({ status: 'unknown', reason: `A frame on ${bus.name} has no payload size, so the time it takes is not known.` });
  if (isCanFd(bus)) return all({ status: 'unknown', reason: `${bus.name} is CAN FD, whose frames are not modelled. They are sized as classic CAN.` });
  const misfit = bus.protocol === 'CAN' ? frames.map((f) => frameAddress(bus, f)).find((a) => parseAddress(a) !== undefined && addressProblem(bus, a)) : undefined;
  if (misfit) return all({ status: 'unknown', reason: `The frame lengths on ${bus.name} are not certain. ${addressProblem(bus, misfit)}` });
  if (frames.length === 1) return all({ status: 'bounded', ms: sendMs(frames[0]) + (frames[0].jitterMs ?? 0) });
  if (bus.protocol !== 'CAN') return all({ status: 'unknown', reason: `The order in which ${bus.name} sends its frames is not recorded.` });
  const priority = (f: Frame) => f.priority ?? parseAddress(frameAddress(bus, f));
  const missing = frames.filter((f) => priority(f) === undefined);
  if (missing.length) return all({ status: 'unknown', reason: `${missing.length} of ${frames.length} frames on ${bus.name} have no frame ID, so their priority is unknown.` });
  if (new Set(frames.map(priority)).size < frames.length) return all({ status: 'unknown', reason: `Two frames on ${bus.name} have the same priority.` });
  const set = frames.map((f): PeriodicFrame => ({ id: f.id, priority: priority(f)!, sendMs: sendMs(f), periodMs: 1000 / f.rateHz, jitterMs: f.jitterMs }));
  for (const f of frames) out.set(f.id, responseTime(set, f.id, 1000 / bus.bitRate!));
  return out;
}
