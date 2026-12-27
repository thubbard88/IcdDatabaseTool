import type { Bus, Frame, Message, Project, Realization, Signal } from './model/types';
import { boundsFor, busBounds, type Bounds, type BusBound } from './busBound';
import { frameBits, framesSent } from './busLoad';
import { isSent, receiversOf } from './connections';
import { against, hasDelay, receiverDelay, samplingAt, spare, tooSlow, type Outcome, type ReceiverDelay } from './endToEndDelay';
import { frameSignals } from './frames';
import { invalidInput, limitFaults } from './inputFaults';
import { carriesFrames, delayRule, notAssessed, sendMs, valueOf, wireParts, withBusTypes, type WirePart } from './protocols';
import { busByName, messageById, signalById } from './routing';
import { sourceOf } from './sources';

/**
 * Delay of a signal to its receivers. It starts with the delay specified for
 * the publisher, which covers the wait for the next transmission. Time on the
 * bus is a verified bound where the priority of every frame is known (see
 * busBound.ts). Otherwise it is an estimate: this frame plus every other frame
 * on the bus going first once, which a frame that recurs while this one waits
 * can exceed. What each receiver adds is worked out in endToEndDelay.ts. The
 * path takes the result of its slowest receiver as a whole, never the largest
 * parts of different receivers.
 */

export interface TimingPath extends Outcome {
  signal: Signal;
  message: Message;
  /** Who sends it, where several LRUs send the same message definition. */
  source?: string;
  realization: Realization;
  bus: Bus;
  frame: Frame;
  receivers: string[];
  /** Period of the frame that carries it. */
  periodMs: number;
  /** Specified delay of the publisher. Absent when the signal states none. */
  specifiedMs?: number;
  /** The frame is not sent often enough for the specified delay. */
  slow: boolean;
  /** Nothing else is sent on the bus. */
  alone: boolean;
  /** Total bus transfer: other frames ahead plus this one. A bound when `bound` is one, an estimate when it is unknown, absent when overloaded. */
  busMs?: number;
  bound: BusBound;
  frameMs: number;
  frameBits: number;
  /** The bits of the frame by the rate they are sent at. */
  wire: WirePart[];
  /** One result for each receiver. */
  results: ReceiverDelay[];
  /** The receiver with the longest known delay: the one that decides the path. */
  governing?: ReceiverDelay;
}

/** Time for every frame on the bus to be sent once. */
export function busCycleMs(p: Project, bus: Bus): number {
  return bus.bitRate ? sendMs(bus, framesSent(p, bus)) : 0;
}

/**
 * Whether every other frame going first once says anything about the wait. Not where a schedule decides: a frame with
 * no place in it is never sent. Not where nobody knows how the bus works either. Such a frame has a proven bound or no figure.
 */
function canEstimate(bus: Bus): boolean {
  const kind = valueOf(delayRule(bus.protocol))?.kind;
  return kind !== undefined && kind !== 'schedule';
}

/** Whether a frame has a time on the bus: a bound, no limit, or an estimate where one can stand in. */
const hasFigure = (bus: Bus, bound: BusBound) => bound.status !== 'unknown' || (!bound.invalid && canEstimate(bus));

/** How the time of a frame is worked out: "500 bytes × 10 bits / 500000 bit/s", or "135 bits / 500000 bit/s", with a term for each rate. */
export const transmissionText = (t: Pick<TimingPath, 'wire'>) => t.wire.map((w) => `${w.each ? `${w.each.bytes} ${w.each.bytes === 1 ? 'byte' : 'bytes'} × ${w.each.bits} bits` : `${w.bits} bits`} / ${w.bitRate} bit/s`).join(' + ');

/** Time every frame of a bus takes once, for a first guess at the wait. NaN where that says nothing about it. */
export const estimateMs = (p: Project, bus: Bus): number => (canEstimate(bus) && !notAssessed(bus) ? busCycleMs(p, bus) : NaN);

/** Why a frame has no time on the bus, not even an estimate. Reads on as "..., so the delay is not checked". */
export function untimedReason(p: Project, bus: Bus, f: Frame, bounds: ReadonlyMap<string, BusBound> = busBounds(p, bus)): string | undefined {
  const why = notAssessed(bus);
  if (why) return why;
  const bound = bounds.get(f.id);
  return bound?.status === 'unknown' && !hasFigure(bus, bound) ? bound.reason.replace(/\.$/, '') : undefined;
}

type Parts = Omit<TimingPath, keyof Outcome | 'results' | 'governing'>;

function withResults(p: Project, parts: Parts, samplings: ReceiverDelay['sampling'][]): TimingPath {
  const path: TimingPath = { ...parts, results: [], status: 'incomplete', byEstimate: parts.bound.status === 'unknown', late: false, limitMs: parts.signal.endToEndMs };
  path.results = parts.receivers.map((d, i) => receiverDelay(p, path, d, samplings[i]));
  path.governing = path.results.reduce<ReceiverDelay | undefined>((a, b) => (a && (a.knownMs?.worst ?? 0) >= (b.knownMs?.worst ?? 0) ? a : b), undefined);
  if (path.busMs === undefined) return Object.assign(path, { status: 'overloaded', late: true });
  // With no receiver there is no end-to-end delay, only the part up to the bus.
  Object.assign(path, against(path.limitMs, path.governing ? path.governing.knownMs!.worst : (parts.specifiedMs ?? 0) + path.busMs, false));
  // One receiver with a missing input leaves the path open, because that receiver may be the slowest.
  if (path.governing && path.results.every((r) => r.status !== 'incomplete')) {
    path.status = path.governing.status;
    path.marginMs = path.governing.marginMs;
  }
  return path;
}

export function timingPaths(p: Project, boundsOf = boundsFor(p)): TimingPath[] {
  return withBusTypes(p.busTypes, () => pathsIn(p, boundsOf));
}

function pathsIn(p: Project, boundsOf: Bounds): TimingPath[] {
  const out: TimingPath[] = [];
  const busOf = new Map<string, { bounds: ReadonlyMap<string, BusBound>; estimateMs: number; alone: boolean }>();
  for (const realization of p.realizations) {
    if (realization.example) continue;
    const bus = busByName(p, realization.bus);
    const message = messageById(p, realization.messageId);
    if (!bus || !bus.bitRate || !message || notAssessed(bus)) continue;
    const receivers = receiversOf(p, realization);
    if (!receivers.length && !isSent(p, realization)) continue;
    let onBus = busOf.get(bus.name);
    if (!onBus) busOf.set(bus.name, (onBus = { bounds: boundsOf(bus), estimateMs: busCycleMs(p, bus), alone: framesSent(p, bus).length < 2 }));
    const { bounds, estimateMs } = onBus;
    const source = sourceOf(p, message.id);
    const group: TimingPath[] = [];
    for (const frame of realization.frames) {
      const bound = bounds.get(frame.id) ?? { status: 'unknown', reason: 'Not analysed.' };
      if (!hasFigure(bus, bound)) continue;
      const busMs = bound.status === 'bounded' ? bound.ms : bound.status === 'unknown' ? bound.ms ?? estimateMs : undefined;
      // The rest is the same for every signal of the frame.
      let ofFrame: Pick<Parts, 'alone' | 'periodMs' | 'frameBits' | 'frameMs' | 'wire'> | undefined;
      let samplings: ReceiverDelay['sampling'][] = [];
      for (const id of frameSignals(p, realization, frame).signalIds) {
        const signal = signalById(p, id);
        if (!signal || !hasDelay(signal) || limitFaults(signal).length) continue;
        if (!ofFrame) {
          const periodMs = 1000 / frame.rateHz;
          ofFrame = { alone: onBus.alone, periodMs, frameBits: frameBits(bus, frame), frameMs: sendMs(bus, [frame]), wire: valueOf(wireParts(bus, frame)) ?? [] };
          samplings = receivers.map((d) => samplingAt(p, d, periodMs));
        }
        group.push(withResults(p, {
          signal, message, ...(source === undefined ? {} : { source }), realization, bus, frame, receivers, busMs, bound, ...ofFrame,
          specifiedMs: signal.latencyMs,
          slow: tooSlow(signal.latencyMs, frame.rateHz),
        }, samplings));
      }
    }
    // Tightest limits first, then the shortest specified delays; the sort is stable, so signal order is kept within them.
    const last = (ms: number | undefined) => ms ?? Number.MAX_VALUE;
    out.push(...group.sort((a, b) => last(a.limitMs) - last(b.limitMs) || last(a.specifiedMs) - last(b.specifiedMs)));
  }
  return out;
}

/** Signals with a specified delay or an end-to-end limit that reach a bus but cannot be timed, with the input that is missing. */
export function untimed(p: Project, boundsOf = boundsFor(p)): { signal: Signal; realization: Realization; reason: string; frame: Frame }[] {
  return withBusTypes(p.busTypes, () => untimedIn(p, boundsOf));
}

function untimedIn(p: Project, boundsOf: Bounds): { signal: Signal; realization: Realization; reason: string; frame: Frame }[] {
  return p.realizations.filter((r) => !r.example).flatMap((realization) => {
    const bus = busByName(p, realization.bus);
    if (!bus || !carriesFrames(bus)) return [];
    const bounds = boundsOf(bus);
    return realization.frames.flatMap((f) => {
      const why = untimedReason(p, bus, f, bounds);
      return frameSignals(p, realization, f).signalIds.flatMap((id) => {
        const signal = signalById(p, id);
        if (!signal || !hasDelay(signal)) return [];
        const [limit] = limitFaults(signal);
        const reason = why ?? (limit && invalidInput(limit));
        return reason ? [{ signal, realization, frame: f, reason }] : [];
      });
    });
  });
}

/** "[Mach]", or "[Mach] from ADC-L" where it has several sources. */
export const signalText = (t: Pick<TimingPath, 'signal' | 'source'>) => t.signal.name + (t.source === undefined ? '' : ` from ${t.source}`);

/** "+18.7 ms" or "−1.3 ms" */
export const signedMs = (ms: number) => (ms < 0 ? '−' : '+') + Math.abs(ms).toFixed(1) + ' ms';

/** Enough decimals that a value just off zero does not read as zero. */
const size = (ms: number) => {
  const n = Math.abs(ms);
  const digits = [1, 2, 3].find((d) => Number(n.toFixed(d)) > 0) ?? 4;
  return n.toFixed(digits) + ' ms';
};

/** The margin in words. Never a bare positive figure unless it is proven. */
export function marginText(o: Outcome): string {
  if (o.status === 'overloaded') return o.limitMs === undefined ? 'No finite delay' : 'No finite margin';
  if (o.limitMs === undefined) return 'No limit set';
  const known = o.knownMarginMs!;
  if (o.status === 'incomplete') return o.late ? `At least ${size(known)} over${o.byEstimate ? ', by estimate' : ''}` : 'Incomplete';
  const by = o.byEstimate ? ' by estimate' : '';
  if (known === 0) return `0.0 ms, exactly at the limit${by}`;
  return `${known < 0 ? '−' : '+'}${size(known)}${known < 0 ? `, over${by}` : by && `,${by}`}`;
}

/** The slowest delay in words: "At least 24.3 ms" while a part is missing. */
export function delayText(o: Outcome): string {
  if (o.knownDelayMs === undefined) return 'No finite delay';
  return `${o.status === 'incomplete' ? 'At least ' : ''}${size(o.knownDelayMs)}${o.byEstimate ? ', by estimate' : ''}`;
}

/** The margin where there is an end-to-end limit, or else the delay itself. */
export const outcomeText = (o: Outcome) => (o.limitMs === undefined ? delayText(o) : `margin ${marginText(o)}`);

/** Green only for a proven pass, and no colour for a delay that nothing judges. */
export const outcomeTone = (o: Outcome): 'ok' | 'warn' | 'error' | undefined =>
  (o.late ? 'error' : o.status === 'incomplete' ? 'warn' : o.limitMs === undefined ? undefined : o.status === 'bounded' ? 'ok' : 'warn');

/**
 * The slowest of some rates at which the frame meets the specified delay and
 * the end-to-end limit, with the bus as busy as it is. Sending more often
 * shortens the end-to-end delay only through a sampling method that waits for
 * later samples. Undefined when none of them does both.
 */
export function rateFor(t: TimingPath, rates: number[]): number | undefined {
  const inTime = (hz: number) => t.results.every((r) => {
    if (r.limitMs === undefined || !r.knownMs) return r.limitMs === undefined;
    const k = r.sampling.choice.method?.delay.worst ?? 0;
    return spare(r.limitMs, r.knownMs.worst - (r.sampling.methodMs?.worst ?? 0) + k * (1000 / hz + (r.sampling.sampleMs?.worst ?? 0))) >= 0;
  });
  return rates.find((hz) => !tooSlow(t.specifiedMs, hz) && inTime(hz));
}

export const STATUS_LABEL = { bounded: 'Bounded', estimated: 'Estimated', overloaded: 'Overloaded', incomplete: 'Incomplete' } as const;
