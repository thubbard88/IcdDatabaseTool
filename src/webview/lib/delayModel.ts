import type { ScreenId } from './checks';
import type { ReceiverDelay } from './endToEndDelay';
import { methodLabel } from './sampling';
import { busOnly, marginText, transmissionText } from './timing';

/** The names, definitions and worked figures of the delay model, in one place so that every view uses the same words. */

export interface Term {
  label: string;
  definition: string;
  /** Where the input is set. */
  input?: { screen: ScreenId; label: string };
}

export const TERMS = {
  send: {
    label: 'Transmit scheduling wait',
    definition: 'From a new value being available at the publisher to the scheduled release of its frame, in ms. The frame period is Tf = 1000 / frame rate in Hz. Nominal is half a period and slowest is a whole one, because the phase between the two is not known. It uses the rate of the physical frame, not the update rate the signal requires.',
    input: { screen: 'messages', label: 'Frame rates' },
  },
  access: {
    label: 'Bus access wait',
    definition: 'From the frame being ready to it starting on the bus, in ms. Nominal is zero: it assumes no other frame is in the way. Slowest is a proven bound where the priority of every frame is known, otherwise an estimate in which every other frame goes first once. An overloaded bus has no limit.',
    input: { screen: 'messages', label: 'Frame IDs and priorities' },
  },
  frame: {
    label: 'Transmission',
    definition: 'Time the frame itself takes on the bus, in ms: 1000 × frame bits / bit rate, with each part at its own rate where a frame has two. With the access wait it makes up B, bus access + transmission.',
    input: { screen: 'buses', label: 'Bit rates' },
  },
  receive: {
    label: 'Receiver sampling wait',
    definition: 'From the frame arriving to the next time the receiving task reads its mailbox, in ms. The sample period is Tr = 1000 / receiver rate in Hz. Nominal is half of it and slowest is all of it. This is about alignment in time, not the resolution of the encoding.',
    input: { screen: 'devices', label: 'Receiver sampling' },
  },
  method: {
    label: 'Reconstruction delay',
    definition: 'What the sampling method adds before the rebuilt value is available, in ms: its delay coefficient in samples, times the larger of Tf and Tr.',
    input: { screen: 'devices', label: 'Receiver sampling' },
  },
  margin: {
    label: 'Remaining latency budget',
    definition: 'The latency limit of the signal minus the slowest modelled delay, in ms. Positive is time to spare, negative is over budget, zero is exactly at the limit. It is a proven pass only when the result is bounded.',
    input: { screen: 'signals', label: 'Latency limits' },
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

export type DelayPart = 'send' | 'access' | 'frame' | 'receive' | 'method';

/** Two decimals, less trailing zeros: 20, 1.3, 0.27. */
export const plain = (n: number) => String(Number(n.toFixed(2)));
/** Coefficients keep enough digits to tell 1/12 from 1/8. */
export const coefficient = (n: number) => String(Number(n.toPrecision(4)));
const signed = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n).toFixed(2);
const orBlank = (n: number | undefined, name: string) => (n === undefined ? name : plain(n));

export type Step = [label: string, text: string];

/** The margin of one receiver worked through with its own numbers. */
export function marginSteps(r: ReceiverDelay): Step[] {
  const { path, sampling: s } = r;
  const tr = s.sampleMs?.worst;
  const k = s.methodMs && s.choice.method?.delay.worst;
  const steps: Step[] = [
    ['Latency limit L', `${plain(r.limitMs)} ms`],
    ['Frame period Tf', `1000 / ${path.frame.rateHz} Hz = ${plain(path.waitMs)} ms`],
    ['Transmission', `${transmissionText(path)} = ${plain(r.frameMs)} ms`],
    ['Bus access + transmission B', r.busMs ? `${plain(r.accessMs!.worst)} + ${plain(r.frameMs)} = ${plain(r.busMs.worst)} ms, ${r.byEstimate ? 'by estimate' : 'a proven bound'}` : 'No limit'],
    ['Receiver period Tr', tr === undefined ? (s.rateInvalid ? 'Invalid input' : 'Not configured') : `1000 / ${s.rateHz} Hz = ${plain(tr)} ms`],
    ['Sample spacing T', tr === undefined ? `At least Tf = ${plain(s.spacingMs)} ms, while Tr is not configured` : `max(${plain(path.waitMs)}, ${plain(tr)}) = ${plain(s.spacingMs)} ms`],
    ['Delay coefficient k_w', k === undefined ? `${s.choice.method ? 'Invalid input, ' : ''}${methodLabel(s.choice)}` : `${coefficient(k)} samples, ${methodLabel(s.choice)}`],
    ['Formula', 'L − (Tf + B + Tr + k_w × T)'],
  ];
  if (!r.busMs) return [...steps, ['Result', `No finite margin. ${path.bound.status === 'overload' ? path.bound.reason : ''}`.trim()]];
  const sum = `${plain(r.limitMs)} − (${plain(path.waitMs)} + ${plain(r.busMs.worst)} + ${orBlank(tr, 'Tr')} + ${orBlank(k, 'k_w')} × ${k === 0 && tr === undefined ? 'T' : plain(s.spacingMs)})`;
  if (r.marginMs !== undefined) return [...steps, ['Substituted', `${sum} = ${signed(r.marginMs)} ms`], ['Result', marginText(r)]];
  return [...steps, ['Substituted', sum], ['Known part', `${plain(r.knownMs!.worst)} ms, so the margin can be no better than ${signed(r.knownMarginMs!)} ms`], ['Result', `${marginText(r)}. ${r.missing.join('. ')}.`]];
}

/** The partial comparison of the bus time alone. */
export function busOnlySteps(r: ReceiverDelay): Step[] {
  const o = busOnly(r.path);
  return [
    ['Formula', 'L − B, a partial comparison: bus time only'],
    ['Result', o.marginMs === undefined ? 'No finite margin' : `${plain(r.limitMs)} − ${plain(r.busMs!.worst)} = ${signed(o.marginMs)} ms`],
  ];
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
export type PartValue = { nominal: number; worst: number; atLeast?: boolean } | { none: 'No limit' | 'Not configured' | 'Unknown method' | 'Invalid input' };

export function partOf(r: ReceiverDelay, part: DelayPart | 'bus'): PartValue {
  const { sampling: s } = r;
  switch (part) {
    case 'send': return r.sendMs;
    case 'frame': return { nominal: r.frameMs, worst: r.frameMs };
    case 'access': return r.accessMs ?? { none: 'No limit' };
    case 'bus': return r.busMs ?? { none: 'No limit' };
    case 'receive': return s.sampleMs ?? { none: s.rateInvalid ? 'Invalid input' : 'Not configured' };
    case 'method': return s.methodMs ? { ...s.methodMs, atLeast: s.methodAtLeast } : { none: s.choice.method ? 'Invalid input' : 'Unknown method' };
  }
}

/** The slowest modelled delay in words, with what it rests on. */
export function totalText(r: ReceiverDelay): string {
  if (!r.knownMs) return 'No finite delay';
  if (r.worstMs === undefined) return `${r.knownMs.worst.toFixed(2)} ms known, incomplete`;
  return `${r.worstMs.toFixed(2)} ms, ${r.byEstimate ? 'estimated' : 'bounded'}`;
}
