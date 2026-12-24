import type { Project } from '../model/types';
import { deviceById } from './routing';
import { receiverSampling, valueError, type ReceiverSampling, type Span, type ValueError } from './sampling';
import type { TimingPath } from './timing';

/**
 * Delay of one signal from the publisher having a new value to one receiving
 * LRU using it, nominal and worst case.
 *
 *   wait to send   half a frame period on average, a whole one at worst
 *   on the bus     this frame alone, or behind every other frame on the bus
 *   sampling       the wait for the receiver's next sample (quantization delay)
 *   method         what the receiver's sampling method adds
 */
export interface ReceiverDelay {
  path: TimingPath;
  receiver: string;
  sampling: ReceiverSampling;
  sendMs: Span;
  busMs: Span;
  nominalMs: number;
  worstMs: number;
  limitMs: number;
  /** Limit minus the worst case; negative is over. */
  marginMs: number;
  error?: ValueError;
}

export function receiverDelays(p: Project, paths: TimingPath[]): ReceiverDelay[] {
  return paths.flatMap((path) =>
    path.receivers.map((receiver): ReceiverDelay => {
      const sampling = receiverSampling(p, deviceById(p, receiver), path.waitMs);
      const sendMs = { nominal: path.waitMs / 2, worst: path.waitMs };
      const busMs = { nominal: path.frameMs, worst: path.busMs };
      const nominalMs = sendMs.nominal + busMs.nominal + sampling.sampleMs.nominal + sampling.methodMs.nominal;
      const worstMs = sendMs.worst + busMs.worst + sampling.sampleMs.worst + sampling.methodMs.worst;
      return {
        path, receiver, sampling, sendMs, busMs, nominalMs, worstMs, limitMs: path.limitMs, marginMs: path.limitMs - worstMs,
        error: valueError(sampling.method, path.signal, sampling.spacingMs),
      };
    }),
  );
}
