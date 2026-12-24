import type { Bus, Frame, Message, Project, Realization, Signal } from '../model/types';
import { busBounds, type BusBound } from './busBound';
import { frameBits } from './busLoad';
import { frameSignals } from './frames';
import { receiverSampling } from './sampling';
import { busByName, canTransmit, deviceById, messageById, publishersOf, realizationsOn, receiversOn, signalById } from './routing';

/**
 * Age of a signal at the receiver.
 * Wait to send is one full period of the frame that carries it. Time on the
 * bus is a verified bound where the priority of every frame is known (see
 * busBound.ts). Otherwise it is an estimate: this frame plus every other frame
 * on the bus going first once, which a frame that recurs while this one waits
 * can exceed. Sampling is the receiver's wait for its next sample plus what
 * its sampling method adds; it is zero until a receiver is given a sample rate
 * or a method with delay.
 */

export interface TimingPath {
  signal: Signal;
  message: Message;
  realization: Realization;
  bus: Bus;
  frame: Frame;
  receivers: string[];
  waitMs: number;
  /** Total bus transfer: other frames ahead plus this one. A bound when `bound` is one, else an estimate. */
  busMs: number;
  bound: BusBound;
  frameMs: number;
  frameBits: number;
  limitMs: number;
  /** Worst-case delay at the slowest receiver from its sampling: the wait for its next sample plus what its method adds. */
  samplingMs: number;
}

/** Time for every frame on the bus to be sent once. */
export function busCycleMs(p: Project, bus: Bus): number {
  if (!bus.bitRate) return 0;
  const bits = realizationsOn(p, bus.name).reduce((sum, r) => sum + r.frames.reduce((s, f) => s + frameBits(bus, f), 0), 0);
  return (bits / bus.bitRate) * 1000;
}

export function timingPaths(p: Project): TimingPath[] {
  const out: TimingPath[] = [];
  const boundsOf = new Map<string, Map<string, BusBound>>();
  for (const realization of p.realizations) {
    if (realization.example) continue;
    const bus = busByName(p, realization.bus);
    const message = messageById(p, realization.messageId);
    if (!bus || !bus.bitRate || !message) continue;
    const receivers = receiversOn(p, message, bus.name);
    if (!receivers.length && !publishersOf(p, message).some((d) => canTransmit(deviceById(p, d)!, bus.name))) continue;
    const estimateMs = busCycleMs(p, bus);
    let bounds = boundsOf.get(bus.name);
    if (!bounds) boundsOf.set(bus.name, (bounds = busBounds(p, bus)));
    const group: TimingPath[] = [];
    for (const frame of realization.frames) {
      if (!(frame.rateHz > 0)) continue;
      const bound = bounds.get(frame.id) ?? { status: 'unknown', reason: 'Not analysed.' };
      const busMs = bound.status === 'bounded' ? bound.ms : estimateMs;
      for (const id of frameSignals(p, realization, frame).signalIds) {
        const signal = signalById(p, id);
        if (!signal || signal.latencyMs === undefined) continue;
        const bits = frameBits(bus, frame);
        group.push({
          signal, message, realization, bus, frame, receivers, busMs, bound,
          waitMs: 1000 / frame.rateHz,
          frameBits: bits,
          frameMs: (bits / bus.bitRate) * 1000,
          limitMs: signal.latencyMs,
          samplingMs: Math.max(0, ...receivers.map((d) => {
            const r = receiverSampling(p, deviceById(p, d), 1000 / frame.rateHz);
            return r.sampleMs.worst + r.methodMs.worst;
          })),
        });
      }
    }
    // Tightest limits first; the sort is stable, so signal order is kept within a limit.
    out.push(...group.sort((a, b) => a.limitMs - b.limitMs));
  }
  return out;
}

export const marginMs = (path: TimingPath, includeWait: boolean) => path.limitMs - path.busMs - (includeWait ? path.waitMs + path.samplingMs : 0);

/**
 * What can be said about a path. 'late' and 'met' rest on a bound; the
 * 'estimated' pair rest on the one-pass estimate; 'overload' has no figure.
 */
export type Verdict = 'met' | 'late' | 'estimated' | 'estimated-late' | 'overload';
export function verdict(path: TimingPath, includeWait = true): Verdict {
  if (path.bound.status === 'overload') return 'overload';
  const late = marginMs(path, includeWait) < 0;
  // The estimate leaves interference out, so a path it finds late is late.
  if (path.bound.status === 'bounded') return late ? 'late' : 'met';
  return late ? 'estimated-late' : 'estimated';
}

/** "+18.7 ms" or "−1.3 ms" */
export const signedMs = (ms: number) => (ms < 0 ? '−' : '+') + Math.abs(ms).toFixed(1) + ' ms';
