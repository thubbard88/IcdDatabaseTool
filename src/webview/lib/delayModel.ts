import type { ScreenId } from './checks';
import { slowText, type ReceiverDelay } from './endToEndDelay';
import { methodLabel } from './sampling';
import { transmissionText, type TimingPath } from './timing';

/** The names, definitions and worked figures of the delay model, in one place so that every view uses the same words. */

export interface Term {
  label: string;
  definition: string;
  /** Where the input is set. */
  input?: { screen: ScreenId; label: string };
}

export const TERMS = {
  specified: {
    label: 'Specified delay',
    definition: 'D, the longest time from a new value existing in the publishing LRU until its message is in the output buffer, in ms. It is stated for the signal and covers everything inside the publisher, the wait for the next transmission too. Nominal and slowest are the same. The frame has to be sent at least every D ms, or the publisher cannot meet it.',
    input: { screen: 'signals', label: 'Specified delays' },
  },
  access: {
    label: 'Wait for the bus',
    definition: 'From the message being in the output buffer to its frame starting on the bus, in ms. It is zero when nothing else is sent. Nominal is zero: it assumes no other frame is in the way. Slowest is a proven bound where the priority of every frame is known, otherwise an estimate in which every other frame goes first once. An overloaded bus has no limit.',
    input: { screen: 'messages', label: 'Frame IDs and priorities' },
  },
  frame: {
    label: 'Transmission',
    definition: 'Time the frame itself takes on the bus, in ms: its bits divided by the bit rate, with each part at its own rate where a frame has two. On a serial line every byte takes a start bit, the data bits, a parity bit if there is one, and the stop bits: 10 bits with 8 data bits, no parity and one stop bit, 11 with two.',
    input: { screen: 'buses', label: 'Bit rates' },
  },
  receive: {
    label: 'Receiver sampling wait',
    definition: 'From the frame arriving to the next time the receiving task reads its mailbox, in ms. The sample period is Tr = 1000 / receiver rate in Hz. Nominal is half of it and slowest is all of it, because the two LRUs are not synchronised. This is about alignment in time, not the resolution of the encoding.',
    input: { screen: 'devices', label: 'Receiver sampling' },
  },
  method: {
    label: 'Reconstruction delay',
    definition: 'What the sampling method adds before the rebuilt value is available, in ms: its delay coefficient in samples, times the larger of Tf and Tr, where Tf = 1000 / frame rate. It is zero for zero-order hold.',
    input: { screen: 'devices', label: 'Receiver sampling' },
  },
  margin: {
    label: 'Margin',
    definition: 'The end-to-end limit of the signal minus its slowest end-to-end delay, in ms. Negative is over the limit, zero is exactly at it. It is a proven pass only when the result is bounded. A signal without a limit has a delay and no margin, and that is not a fault.',
    input: { screen: 'signals', label: 'End-to-end limits' },
  },
  nominalError: {
    label: 'Nominal sampling-error estimate',
    definition: 'Output of a sampling model, in signal units and as a percentage of the full span. It assumes the signal is a sine across its whole functional range at its bandwidth, which overstates slowly varying quantities. It is not a measured mean, an RMS or a confidence interval.',
    input: { screen: 'signals', label: 'Bandwidth and range' },
  },
  worstError: {
    label: 'Worst-model sampling-error estimate',
    definition: 'The same model with the largest error coefficient of the method, capped at the full span. The cap is a convention of the model and does not prove that an extrapolating method cannot overshoot.',
    input: { screen: 'signals', label: 'Bandwidth and range' },
  },
} satisfies Record<string, Term>;

export type DelayPart = 'specified' | 'access' | 'frame' | 'receive' | 'method';

/** Two decimals, less trailing zeros: 20, 1.3, 0.27. */
export const plain = (n: number) => String(Number(n.toFixed(2)));
/** Coefficients keep enough digits to tell 1/12 from 1/8. */
export const coefficient = (n: number) => String(Number(n.toPrecision(4)));
const signed = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n).toFixed(2);
const orBlank = (n: number | undefined, name: string) => (n === undefined ? name : plain(n));

export type Step = [label: string, text: string];

/** Why the wait for the bus is what it is. */
function accessText(r: ReceiverDelay): string {
  if (!r.accessMs) return `No limit. ${r.path.bound.status === 'overload' ? r.path.bound.reason : ''}`.trim();
  const { worst } = r.accessMs;
  if (r.path.alone) return worst < 1e-9 ? `0 ms, nothing else is sent on ${r.path.bus.name}` : `${plain(worst)} ms, the jitter of the frame. Nothing else is sent on ${r.path.bus.name}`;
  return `${plain(worst)} ms for other frames, ${r.byEstimate ? 'by estimate' : 'a proven bound'}`;
}

/** The end-to-end delay to one receiver worked through with its own numbers, and the margin when there is a limit. */
export function delaySteps(r: ReceiverDelay): Step[] {
  const { path, sampling: s, specifiedMs: d } = r;
  const tr = s.sampleMs?.worst;
  const k = s.choice.method?.delay.worst;
  const steps: Step[] = [
    ['Specified delay', d === undefined ? 'Not set' : `${plain(d)} ms`],
    ['Wait for the bus', accessText(r)],
    ['Transmission', `${transmissionText(path)} = ${plain(r.frameMs)} ms`],
    ['Receiver period', tr === undefined ? 'Not configured' : `1000 / ${s.rateHz} Hz = ${plain(tr)} ms`],
    ['Reconstruction', k === undefined ? methodLabel(s.choice)
      : k === 0 ? `0 ms, ${methodLabel(s.choice)}`
        : `${coefficient(k)} × ${tr === undefined ? `at least ${plain(s.spacingMs)}` : `max(${plain(path.periodMs)}, ${plain(tr)})`} = ${tr === undefined ? 'at least ' : ''}${plain(s.methodMs!.worst)} ms, ${methodLabel(s.choice)}`],
  ];
  if (!r.knownMs) return [...steps, ['End-to-end delay', 'No finite delay']];
  const sum = [orBlank(d, 'specified delay'), plain(r.accessMs!.worst), plain(r.frameMs), orBlank(tr, 'receiver period'), orBlank(s.methodMs?.worst, 'reconstruction')].join(' + ');
  const basis = r.byEstimate ? ', by estimate' : '';
  steps.push(['End-to-end delay', r.worstMs === undefined ? `${sum} = at least ${plain(r.knownMs.worst)} ms${basis}. ${r.missing.join('. ')}.` : `${sum} = ${plain(r.worstMs)} ms${basis}`]);
  if (r.limitMs === undefined) return steps;
  return [...steps, ['End-to-end limit', `${plain(r.limitMs)} ms`],
    ['Margin', r.marginMs === undefined ? `${plain(r.limitMs)} − ${plain(r.knownMs.worst)} = at most ${signed(r.knownMarginMs!)} ms` : `${plain(r.limitMs)} − ${plain(r.knownMs.worst)} = ${signed(r.marginMs)} ms`]];
}

/** Whether the frame is sent often enough for the specified delay, with both numbers. */
export function rateStep(path: Pick<TimingPath, 'specifiedMs' | 'slow' | 'frame' | 'periodMs'>): Step[] {
  const { specifiedMs: d, frame } = path;
  if (d === undefined) return [];
  return [['Frame rate', path.slow ? slowText(d, frame.rateHz) : `Sent every ${plain(path.periodMs)} ms, 1000 / ${frame.rateHz} Hz. That fits in the specified delay of ${plain(d)} ms`]];
}

/** The sampling error of one receiver worked through with its own numbers, or the reason there is none. */
export function errorSteps(r: ReceiverDelay): Step[] {
  const { signal } = r.path;
  const method = r.sampling.choice.method;
  if (!r.error || !method) return [['Result', `Not available. ${r.errorProblem ?? ''}`.trim()]];
  const range = signal.max! - signal.min!;
  const delta = r.sampling.spacingMs / 1000;
  const n = method.error.order;
  const unit = r.error.unit ? ` ${r.error.unit}` : '';
  const line = (c: number, value: number, pct: number, capped: boolean) =>
    `min(${plain(range)}, ${coefficient(c)} × (2π × ${plain(signal.bandwidthHz!)} × ${coefficient(delta)})${n === 2 ? '²' : ''} × ${plain(range / 2)}) = ${plain(value)}${unit}, ${pct.toFixed(2)}% of span${capped ? ', capped at the full range' : ''}`;
  return [
    ['Range R', `${plain(signal.max!)} − ${plain(signal.min!)} = ${plain(range)}${unit}`],
    ['Amplitude A', `R / 2 = ${plain(range / 2)}${unit}`],
    ['Bandwidth f', `${plain(signal.bandwidthHz!)} Hz`],
    ['Sample spacing Δ', `max(Tf, Tr) / 1000 = ${coefficient(delta)} s${r.errorProvisional ? ', provisional: the receiver rate is not configured, so only the frame period is used' : ''}`],
    ['Method', `${methodLabel(r.sampling.choice)}: order n = ${n}, c = ${coefficient(method.error.nominal)} nominal and ${coefficient(method.error.worst)} worst`],
    ['Formula', 'E = min(R, c × (2π × f × Δ)^n × A)'],
    ['Nominal', line(method.error.nominal, r.error.nominal, r.error.nominalPct, r.error.nominalCapped)],
    ['Worst model', line(method.error.worst, r.error.worst, r.error.worstPct, r.error.worstCapped)],
    ...(method.delay.worst > 0 ? [['Reference time', 'The rebuilt value is compared with the signal at the earlier time it stands for. Its age is counted as reconstruction delay, not here.'] as Step] : []),
  ];
}

/** One part of a delay as it can be shown: a figure, or the words for why there is none. */
export type PartValue = { nominal: number; worst: number; atLeast?: boolean } | { none: 'No limit' | 'Not set' | 'Not configured' | 'Unknown method' };

export function partOf(r: ReceiverDelay, part: DelayPart | 'bus'): PartValue {
  const { sampling: s } = r;
  switch (part) {
    case 'specified': return r.specifiedMs === undefined ? { none: 'Not set' } : { nominal: r.specifiedMs, worst: r.specifiedMs };
    case 'frame': return { nominal: r.frameMs, worst: r.frameMs };
    case 'access': return r.accessMs ?? { none: 'No limit' };
    case 'bus': return r.busMs ?? { none: 'No limit' };
    case 'receive': return s.sampleMs ?? { none: 'Not configured' };
    case 'method': return s.methodMs ? { ...s.methodMs, atLeast: s.methodAtLeast } : { none: 'Unknown method' };
  }
}

/** The slowest modelled delay in words, with what it rests on. */
export function totalText(r: ReceiverDelay): string {
  if (!r.knownMs) return 'No finite delay';
  if (r.worstMs === undefined) return `${r.knownMs.worst.toFixed(2)} ms known, incomplete`;
  return `${r.worstMs.toFixed(2)} ms, ${r.byEstimate ? 'estimated' : 'bounded'}`;
}
