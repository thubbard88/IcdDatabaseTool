import { readNumber } from '../newSignal';

/** What a word or frame sends, held against what the aircraft requires of one signal in it (issue 370). */
export interface Shortfall { rate?: string; step?: string }

/**
 * Where what is sent is too coarse or too slow. It does not stop a save: the figures of a supplier are what the unit
 * sends, and Checks reports them. All figures are as typed or stored.
 */
export function shortfall(required: { rate: string; step: string }, sent: { rate: string; step: string }, unit: string): Shortfall {
  const [needRate, needStep, rate, step] = [required.rate, required.step, sent.rate, sent.step].map(readNumber);
  const u = unit.trim() ? ` ${unit.trim()}` : '';
  return {
    ...(needRate !== undefined && rate !== undefined && rate > 0 && rate < needRate ? { rate: `${rate} Hz is slower than the ${needRate} Hz required` } : {}),
    ...(needStep !== undefined && needStep > 0 && step !== undefined && step > needStep ? { step: `steps of ${step}${u} are coarser than the ${needStep}${u} required` } : {}),
  };
}

export const shortText = (x: Shortfall): string => [x.rate, x.step].filter(Boolean).join(', and ');
