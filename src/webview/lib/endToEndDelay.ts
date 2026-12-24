import type { Project } from '../model/types';
import { deviceById } from './routing';
import { errorGap, receiverSampling, valueError, type ErrorGap, type ReceiverSampling, type Span, type ValueError } from './sampling';
import type { TimingPath } from './timing';

/**
 * What is known about a delay.
 *
 *   bounded      every part is known and the time on the bus is a proven bound
 *   estimated    every part is known, but the time on the bus is an estimate
 *   overloaded   the wait for the bus has no limit, so there is no figure
 *   incomplete   an input is missing, so there is only a known part
 */
export type DelayStatus = 'bounded' | 'estimated' | 'overloaded' | 'incomplete';

/** A delay held against its limit. Every view words its result from this, so they cannot disagree. */
export interface Outcome {
  status: DelayStatus;
  /** The time on the bus is an estimate. Also says so where `status` is incomplete. */
  byEstimate: boolean;
  /** Over the limit, or has no limit at all. True of an incomplete path when its known part alone is over: the missing part can only add. */
  late: boolean;
  /** Limit minus the slowest delay. Absent while that delay is incomplete or has no limit. */
  marginMs?: number;
  /** Limit minus the known part. The margin can be no better than this. Absent only when there is no limit. */
  knownMarginMs?: number;
}

/**
 * Delay of one signal from the publisher having a new value to one receiving
 * LRU using it, nominal and slowest. The one calculation behind every view.
 *
 *   transmit wait    half a frame period, or a whole one
 *   access wait      none, or behind other frames
 *   transmission     this frame alone
 *   receiver wait    half a receiver sample period, or a whole one
 *   reconstruction   what the receiver's sampling method adds
 */
export interface ReceiverDelay extends Outcome {
  path: TimingPath;
  receiver: string;
  sampling: ReceiverSampling;
  sendMs: Span;
  /** Absent when the bus is overloaded for this frame. */
  accessMs?: Span;
  frameMs: number;
  /** Access wait plus transmission. */
  busMs?: Span;
  /** Sum of the parts that are known. Absent when overloaded. */
  knownMs?: Span;
  /** Totals. Absent while incomplete or overloaded. */
  nominalMs?: number;
  worstMs?: number;
  limitMs: number;
  /** What is missing, in plain words. */
  missing: string[];
  error?: ValueError;
  /** Why there is no error figure. It says nothing about the delay, which can be complete without one. */
  errorGap?: ErrorGap;
  /** The error rests on the frame period alone, because the receiver's rate is not set. */
  errorProvisional: boolean;
}

/** Takes rounding in the last binary digits out of a comparison, so a delay exactly at its limit is not late. */
export const spare = (limitMs: number, ms: number) => (Math.abs(limitMs - ms) < 1e-9 ? 0 : limitMs - ms);

export function receiverDelay(p: Project, path: TimingPath, receiver: string): ReceiverDelay {
  const sampling = receiverSampling(p, deviceById(p, receiver), path.waitMs);
  const sendMs = { nominal: path.waitMs / 2, worst: path.waitMs };
  const busMs = path.busMs === undefined ? undefined : { nominal: path.frameMs, worst: path.busMs };
  const part = (of: keyof Span) => (busMs ? sendMs[of] + busMs[of] + (sampling.sampleMs?.[of] ?? 0) + (sampling.methodMs?.[of] ?? 0) : 0);
  const knownMs = busMs && { nominal: part('nominal'), worst: part('worst') };
  const complete = !!knownMs && !sampling.missing.length;
  const byEstimate = path.bound.status === 'unknown';
  const knownMarginMs = knownMs && spare(path.limitMs, knownMs.worst);
  const spacing = valueError(sampling.choice.method, path.signal, sampling.spacingMs);
  return {
    path, receiver, sampling, sendMs, busMs, knownMs, knownMarginMs, byEstimate, frameMs: path.frameMs,
    accessMs: busMs && { nominal: 0, worst: busMs.worst - path.frameMs },
    status: !knownMs ? 'overloaded' : !complete ? 'incomplete' : byEstimate ? 'estimated' : 'bounded',
    nominalMs: complete ? knownMs.nominal : undefined,
    worstMs: complete ? knownMs.worst : undefined,
    limitMs: path.limitMs,
    marginMs: complete ? knownMarginMs : undefined,
    late: knownMarginMs === undefined || knownMarginMs < 0,
    missing: sampling.missing,
    error: spacing, errorGap: errorGap(sampling.choice.method, path.signal), errorProvisional: !!spacing && !sampling.rateHz,
  };
}

/** Every path-and-receiver result, in path order. */
export const receiverDelays = (paths: TimingPath[]): ReceiverDelay[] => paths.flatMap((path) => path.results);
