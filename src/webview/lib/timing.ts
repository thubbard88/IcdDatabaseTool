import type { Bus, Frame, Message, Project, Realization, Signal } from '../model/types';
import { busBounds, type BusBound } from './busBound';
import { frameBits } from './busLoad';
import { receiverDelay, spare, type Outcome, type ReceiverDelay } from './endToEndDelay';
import { frameSignals } from './frames';
import { invalidInput, limitFaults } from './inputFaults';
import { carriesFrames, delayRule, notAssessed, sendMs, valueOf, wireParts, withBusTypes, type WirePart } from './protocols';
import { busByName, messageById, realizationsOn, receiversOn, sendingBuses, signalById } from './routing';

/**
 * Age of a signal at its receivers.
 * The transmit wait is one full period of the frame that carries it. Time on
 * the bus is a verified bound where the priority of every frame is known (see
 * busBound.ts). Otherwise it is an estimate: this frame plus every other frame
 * on the bus going first once, which a frame that recurs while this one waits
 * can exceed. What each receiver adds is worked out in endToEndDelay.ts. The
 * path takes the result of its slowest receiver as a whole, never the largest
 * parts of different receivers.
 */

export interface TimingPath extends Outcome {
  signal: Signal;
  message: Message;
  realization: Realization;
  bus: Bus;
  frame: Frame;
  receivers: string[];
  waitMs: number;
  /** Total bus transfer: other frames ahead plus this one. A bound when `bound` is one, an estimate when it is unknown, absent when overloaded. */
  busMs?: number;
  bound: BusBound;
  frameMs: number;
  frameBits: number;
  /** The bits of the frame by the rate they are sent at. */
  wire: WirePart[];
  limitMs: number;
  /** One result for each receiver. */
  results: ReceiverDelay[];
  /** The receiver with the longest known delay: the one that decides the path. */
  governing?: ReceiverDelay;
}

/** Time for every frame on the bus to be sent once. */
export function busCycleMs(p: Project, bus: Bus): number {
  return bus.bitRate ? sendMs(bus, realizationsOn(p, bus.name).flatMap((r) => r.frames)) : 0;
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

/** How the time of a frame is worked out: "1000 × 135 bits / 500000 bit/s", with a term for each rate. */
export const transmissionText = (t: Pick<TimingPath, 'wire'>) => t.wire.map((w) => `1000 × ${w.bits} bits / ${w.bitRate} bit/s`).join(' + ');

/** Time every frame of a bus takes once, for a first guess at the wait. NaN where that says nothing about it. */
export const estimateMs = (p: Project, bus: Bus): number => (canEstimate(bus) && !notAssessed(bus) ? busCycleMs(p, bus) : NaN);

/** Why a frame has no time on the bus, not even an estimate. Reads on as "..., so the delay is not checked". */
export function untimedReason(p: Project, bus: Bus, f: Frame, bounds = busBounds(p, bus)): string | undefined {
  const why = notAssessed(bus);
  if (why) return why;
  const bound = bounds.get(f.id);
  return bound?.status === 'unknown' && !hasFigure(bus, bound) ? bound.reason.replace(/\.$/, '') : undefined;
}

type Parts = Omit<TimingPath, keyof Outcome | 'results' | 'governing'>;

function withResults(p: Project, parts: Parts): TimingPath {
  const path: TimingPath = { ...parts, results: [], status: 'incomplete', byEstimate: parts.bound.status === 'unknown', late: false };
  path.results = parts.receivers.map((d) => receiverDelay(p, path, d));
  path.governing = path.results.reduce<ReceiverDelay | undefined>((a, b) => (a && (a.knownMs?.worst ?? 0) >= (b.knownMs?.worst ?? 0) ? a : b), undefined);
  if (path.busMs === undefined) return Object.assign(path, { status: 'overloaded', late: true });
  // With no receiver there is no end-to-end delay, only the part up to the bus.
  path.knownMarginMs = path.governing ? path.governing.knownMarginMs : spare(parts.limitMs, parts.waitMs + path.busMs);
  path.late = path.knownMarginMs! < 0;
  // One receiver with a missing input leaves the path open, because that receiver may be the slowest.
  if (path.governing && path.results.every((r) => r.status !== 'incomplete')) {
    path.status = path.governing.status;
    path.marginMs = path.governing.marginMs;
  }
  return path;
}

export function timingPaths(p: Project): TimingPath[] {
  return withBusTypes(p.busTypes, () => pathsIn(p));
}

function pathsIn(p: Project): TimingPath[] {
  const out: TimingPath[] = [];
  const busOf = new Map<string, { bounds: Map<string, BusBound>; estimateMs: number }>();
  for (const realization of p.realizations) {
    if (realization.example) continue;
    const bus = busByName(p, realization.bus);
    const message = messageById(p, realization.messageId);
    if (!bus || !bus.bitRate || !message || notAssessed(bus)) continue;
    const receivers = receiversOn(p, message, bus.name);
    if (!receivers.length && !sendingBuses(p, message.id).includes(bus.name)) continue;
    let onBus = busOf.get(bus.name);
    if (!onBus) busOf.set(bus.name, (onBus = { bounds: busBounds(p, bus), estimateMs: busCycleMs(p, bus) }));
    const { bounds, estimateMs } = onBus;
    const group: TimingPath[] = [];
    for (const frame of realization.frames) {
      const bound = bounds.get(frame.id) ?? { status: 'unknown', reason: 'Not analysed.' };
      if (!hasFigure(bus, bound)) continue;
      const busMs = bound.status === 'bounded' ? bound.ms : bound.status === 'unknown' ? estimateMs : undefined;
      for (const id of frameSignals(p, realization, frame).signalIds) {
        const signal = signalById(p, id);
        if (!signal || signal.latencyMs === undefined || limitFaults(signal).length) continue;
        group.push(withResults(p, {
          signal, message, realization, bus, frame, receivers, busMs, bound,
          waitMs: 1000 / frame.rateHz,
          frameBits: frameBits(bus, frame),
          frameMs: sendMs(bus, [frame]),
          wire: valueOf(wireParts(bus, frame)) ?? [],
          limitMs: signal.latencyMs,
        }));
      }
    }
    // Tightest limits first; the sort is stable, so signal order is kept within a limit.
    out.push(...group.sort((a, b) => a.limitMs - b.limitMs));
  }
  return out;
}

/** Signals with a latency limit that reach a bus but cannot be timed, with the input that is missing. */
export function untimed(p: Project): { signal: Signal; realization: Realization; reason: string; frame: Frame }[] {
  return withBusTypes(p.busTypes, () => untimedIn(p));
}

function untimedIn(p: Project): { signal: Signal; realization: Realization; reason: string; frame: Frame }[] {
  const boundsOf = new Map<string, Map<string, BusBound>>();
  return p.realizations.filter((r) => !r.example).flatMap((realization) => {
    const bus = busByName(p, realization.bus);
    if (!bus || !carriesFrames(bus)) return [];
    const bounds = boundsOf.get(bus.name) ?? busBounds(p, bus);
    boundsOf.set(bus.name, bounds);
    return realization.frames.flatMap((f) => {
      const why = untimedReason(p, bus, f, bounds);
      return frameSignals(p, realization, f).signalIds.flatMap((id) => {
        const signal = signalById(p, id);
        if (signal?.latencyMs === undefined) return [];
        const [limit] = limitFaults(signal);
        const reason = why ?? (limit && invalidInput(limit));
        return reason ? [{ signal, realization, frame: f, reason }] : [];
      });
    });
  });
}

/**
 * The time on the bus alone against the limit. A partial comparison: it leaves
 * out the transmit wait and everything at the receiver, so it shows nothing
 * about the end-to-end delay.
 */
export function busOnly(path: TimingPath): Outcome {
  if (path.busMs === undefined) return { status: 'overloaded', byEstimate: false, late: true };
  const marginMs = spare(path.limitMs, path.busMs);
  return { status: path.byEstimate ? 'estimated' : 'bounded', byEstimate: path.byEstimate, marginMs, knownMarginMs: marginMs, late: marginMs < 0 };
}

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
  if (o.status === 'overloaded') return 'No finite margin';
  const known = o.knownMarginMs!;
  if (o.status === 'incomplete') return o.late ? `At least ${size(known)} over${o.byEstimate ? ', by estimate' : ''}` : 'Incomplete';
  const by = o.byEstimate ? ' by estimate' : '';
  if (known === 0) return `0.0 ms, exactly at the limit${by}`;
  return `${known < 0 ? '−' : '+'}${size(known)}${known < 0 ? `, over${by}` : by && `,${by}`}`;
}

/** Green only for a proven pass. */
export const outcomeTone = (o: Outcome): 'ok' | 'warn' | 'error' => (o.late ? 'error' : o.status === 'bounded' ? 'ok' : 'warn');

export const STATUS_LABEL = { bounded: 'Bounded', estimated: 'Estimated', overloaded: 'Overloaded', incomplete: 'Incomplete' } as const;
