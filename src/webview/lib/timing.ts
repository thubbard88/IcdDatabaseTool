import type { Bus, Frame, Message, Project, Realization, Signal } from '../model/types';
import { frameBits } from './busLoad';
import { receiverSampling } from './sampling';
import { busByName, deviceById, messageById, realizationsOn, receiversOn, signalById } from './routing';

/**
 * Worst-case age of a signal at the receiver.
 * Wait to send is one full period of the frame that carries it. On the bus is
 * that frame plus every other frame on the bus going first once. Sampling is
 * the receiver's wait for its next sample plus what its sampling method adds;
 * it is zero until a receiver is given a sample rate or a method with delay.
 */

export interface TimingPath {
  signal: Signal;
  message: Message;
  realization: Realization;
  bus: Bus;
  frame: Frame;
  receivers: string[];
  waitMs: number;
  /** Total bus transfer: other frames ahead plus this one. */
  busMs: number;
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
  for (const realization of p.realizations) {
    if (realization.example) continue;
    const bus = busByName(p, realization.bus);
    const message = messageById(p, realization.messageId);
    if (!bus || !bus.bitRate || !message) continue;
    const receivers = receiversOn(p, message, bus.name);
    const busMs = busCycleMs(p, bus);
    const group: TimingPath[] = [];
    for (const frame of realization.frames) {
      const ids = frame.signalIds ?? realization.layout?.fields.flatMap((f) => (f.signalId ? [f.signalId] : [])) ?? [];
      for (const id of ids) {
        const signal = signalById(p, id);
        if (!signal || signal.latencyMs === undefined) continue;
        const bits = frameBits(bus, frame);
        group.push({
          signal, message, realization, bus, frame, receivers, busMs,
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

/** "+18.7 ms" or "−1.3 ms" */
export const signedMs = (ms: number) => (ms < 0 ? '−' : '+') + Math.abs(ms).toFixed(1) + ' ms';
