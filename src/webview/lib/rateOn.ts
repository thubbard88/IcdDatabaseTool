import type { Project } from '../../core/model/types';
import { channelsOf } from './analogPolicy';
import { realizationsOf } from './routing';

/** Rate of a message on one bus, from its realization frames, or from how often an analog output is updated. */
export function rateOn(p: Project, messageId: string, bus: string): string {
  const rates = realizationsOf(p, messageId)
    .filter((r) => r.bus === bus)
    .flatMap((r) => [
      ...r.frames.map((f) => `${f.rateHz} Hz`),
      ...channelsOf(p, r).map(({ source }) => (source.kind === 'direct' ? 'Continuous' : source.updateRateHz === undefined ? 'Not set' : `${source.updateRateHz} Hz`)),
    ]);
  return [...new Set(rates)].join(', ') || 'Not set';
}
