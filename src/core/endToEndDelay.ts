import type { Project, Signal } from './model/types';
import { isPositive } from './inputFaults';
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

/** A delay, held against the end-to-end limit where the signal has one. Every view words its result from this, so they cannot disagree. */
export interface Outcome {
  status: DelayStatus;
  /** The time on the bus is an estimate. Also says so where `status` is incomplete. */
  byEstimate: boolean;
  /** Over the end-to-end limit, or overloaded. True of an incomplete path when its known part alone is over: the missing part can only add. Never true for want of a limit. */
  late: boolean;
  /** Slowest delay as far as it is known. Absent only when overloaded. */
  knownDelayMs?: number;
  /** End-to-end limit of the signal. Without one there is a delay, but no margin and no verdict. */
  limitMs?: number;
  /** Limit minus the slowest delay. Absent while that delay is incomplete, or without a limit. */
  marginMs?: number;
  /** Limit minus the known part. The margin can be no better than this. */
  knownMarginMs?: number;
}

/**
 * Delay of one signal from the publisher having a new value to one receiving
 * LRU using it, nominal and slowest. The one calculation behind every view.
 *
 *   specified delay  until the message is in the output buffer, as stated for the signal
 *   access wait      none, or behind other frames
 *   transmission     this frame alone
 *   receiver wait    half a receiver sample period, or a whole one
 *   reconstruction   what the receiver's sampling method adds
 *
 * The wait for the next transmission is inside the specified delay. Whether the
 * frame is sent often enough for that is a check of its own: see tooSlow().
 */
export interface ReceiverDelay extends Outcome {
  path: TimingPath;
  receiver: string;
  sampling: ReceiverSampling;
  /** Absent when the signal states none. */
  specifiedMs?: number;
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

export const NO_SPECIFIED_DELAY = 'Specified delay not set';

/** Whether there is a delay of the signal to show: it states a specified delay, an end-to-end limit, or both. */
export const hasDelay = (s: Pick<Signal, 'latencyMs' | 'endToEndMs'>) => s.latencyMs !== undefined || s.endToEndMs !== undefined;

/** The delay as far as it is known, against the limit if there is one. No known delay means overloaded. */
export function against(limitMs: number | undefined, knownDelayMs: number | undefined, complete: boolean): Pick<Outcome, 'late' | 'knownDelayMs' | 'limitMs' | 'marginMs' | 'knownMarginMs'> {
  const knownMarginMs = limitMs === undefined || knownDelayMs === undefined ? undefined : spare(limitMs, knownDelayMs);
  return { limitMs, knownDelayMs, knownMarginMs, marginMs: complete ? knownMarginMs : undefined, late: knownDelayMs === undefined || (knownMarginMs !== undefined && knownMarginMs < 0) };
}

/** Puts the worst first: overloaded, then the smallest margin, then what has no limit, longest delay first. */
export function worstFirst(a: Outcome, b: Outcome): number {
  const left = (o: Outcome) => (o.status === 'overloaded' ? -Infinity : o.knownMarginMs ?? Infinity);
  const [x, y] = [left(a), left(b)];
  return x === y ? (b.knownDelayMs ?? 0) - (a.knownDelayMs ?? 0) : x - y;
}

/** A value can wait one whole period before it is sent. When that is longer than the specified delay, the publisher cannot meet it. False says nothing where either number is missing or cannot be right. */
export const tooSlow = (specifiedMs: number | undefined, rateHz: number | undefined): boolean => isPositive(specifiedMs) && isPositive(rateHz) && spare(specifiedMs, 1000 / rateHz) < 0;

/** Rates a frame may be sent at when one has to be chosen. */
export const STANDARD_RATES_HZ = [1, 2, 5, 10, 20, 25, 40, 50, 100, 200, 250, 400, 500, 1000];
/** The slowest usual rate that is often enough for a specified delay. */
export const rateThatMeets = (specifiedMs: number): number | undefined => STANDARD_RATES_HZ.find((r) => !tooSlow(specifiedMs, r));
/** The rate above which a signal is sent faster than required: what it needs, or what its specified delay asks for if that is more. */
export const rateEnough = (s: Pick<Signal, 'latencyMs'>, rateHz: number): number => (tooSlow(s.latencyMs, rateHz) ? rateThatMeets(s.latencyMs!) ?? Infinity : rateHz);
/** The rate that a specified delay asks for, rounded up: "50 Hz". */
export const rateForDelay = (specifiedMs: number) => `${Number((Math.ceil(100000 / specifiedMs - 1e-6) / 100).toFixed(2))} Hz`;

/** Said as soon as a delay is typed that a frame carrying the signal cannot meet. Empty where there is nothing to say. */
export function waitWarning(typed: string, frames: { rateHz: number; bus?: string }[]): string {
  const ms = Number(typed.trim());
  const slowest = frames.filter((f) => tooSlow(ms, f.rateHz)).sort((a, b) => a.rateHz - b.rateHz)[0];
  if (!slowest) return '';
  const period = Number((1000 / slowest.rateHz).toPrecision(5));
  return `${slowest.rateHz} Hz${slowest.bus ? ` on ${slowest.bus}` : ''} means up to ${period} ms. Enter ${period} ms or more, or send faster.`;
}

/** The two numbers behind tooSlow(), in words. */
export const slowText = (specifiedMs: number, rateHz: number) => `A value can wait ${Number((1000 / rateHz).toPrecision(5))} ms, one period at ${rateHz} Hz, before it is sent. That is longer than the specified delay of ${specifiedMs} ms, which needs ${rateForDelay(specifiedMs)} or faster.`;

export function receiverDelay(p: Project, path: TimingPath, receiver: string, sampling = samplingAt(p, receiver, path.periodMs)): ReceiverDelay {
  const { specifiedMs } = path;
  const busMs = path.busMs === undefined ? undefined : { nominal: path.frameMs, worst: path.busMs };
  const part = (of: keyof Span) => (busMs ? (specifiedMs ?? 0) + busMs[of] + (sampling.sampleMs?.[of] ?? 0) + (sampling.methodMs?.[of] ?? 0) : 0);
  const knownMs = busMs && { nominal: part('nominal'), worst: part('worst') };
  const missing = [...(specifiedMs === undefined ? [NO_SPECIFIED_DELAY] : []), ...sampling.missing];
  const complete = !!knownMs && !missing.length;
  const byEstimate = path.bound.status === 'unknown';
  const error = valueError(sampling.choice.method, path.signal, sampling.spacingMs.worst);
  return {
    path, receiver, sampling, specifiedMs, busMs, knownMs, byEstimate, frameMs: path.frameMs,
    ...against(path.limitMs, knownMs?.worst, complete),
    accessMs: busMs && { nominal: 0, worst: busMs.worst - path.frameMs },
    status: !knownMs ? 'overloaded' : !complete ? 'incomplete' : byEstimate ? 'estimated' : 'bounded',
    nominalMs: complete ? knownMs.nominal : undefined,
    worstMs: complete ? knownMs.worst : undefined,
    missing,
    error, errorGap: errorGap(sampling.choice.method, path.signal), errorProvisional: !!error && !sampling.rateHz,
  };
}

/** What a receiver does with a frame that is sent this often: the same for every signal in it. */
export const samplingAt = (p: Project, receiver: string, periodMs: number): ReceiverSampling => receiverSampling(p, deviceById(p, receiver), periodMs);

/** Every path-and-receiver result, in path order. */
export const receiverDelays = (paths: TimingPath[]): ReceiverDelay[] => paths.flatMap((path) => path.results);
