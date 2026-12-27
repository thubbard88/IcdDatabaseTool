import type { ScreenId } from './checks';
import type { SamplingMethod, Signal } from '../../core/model/types';
import { slowText, type ReceiverDelay } from './endToEndDelay';
import { methodLabel, perSecond, sharpestBend, spanOf, type ValueError } from './sampling';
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
    definition: 'From the message being in the output buffer to its frame starting on the bus, in ms. It is zero when nothing else is sent. Nominal is zero: it assumes no other frame is in the way. Slowest is a proven bound for a bus without errors where the priority of every frame is known, otherwise an estimate in which every other frame goes first once. An overloaded bus has no limit.',
    input: { screen: 'messages', label: 'Frame IDs and priorities' },
  },
  frame: {
    label: 'Transmission Time',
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
    definition: 'What the sampling method adds before the rebuilt value is available, in ms: its delay coefficient in samples, times the time between two values the receiver uses. With Tf = 1000 / frame rate, that is up to Tf + Tr, because the two LRUs are not synchronised, and the larger of the two on average. It is zero for zero-order hold.',
    input: { screen: 'devices', label: 'Receiver sampling' },
  },
  margin: {
    label: 'Margin',
    definition: 'The end-to-end limit of the signal minus its slowest end-to-end delay, in ms. Negative is over the limit, zero is exactly at it. It is a proven pass only when the result is bounded. A signal without a limit has a delay and no margin, and that is not a fault.',
    input: { screen: 'signals', label: 'End-to-end limits' },
  },
  nominalError: {
    label: 'Average value error',
    definition: 'How far the value a receiver uses is from the real one, on average while the signal changes at its fastest, because the receiver only sees it at certain moments. In the unit of the signal, and as a share of its range. It is not a measured average, and it is smaller whenever the signal changes more slowly.',
    input: { screen: 'signals', label: 'Fastest change' },
  },
  worstError: {
    label: 'Largest value error',
    definition: 'The most that value can be off because of sampling. A receiver that reads every 10 ms can hold a value from a frame sent every 10 ms for up to 20 ms, because the two are not synchronised. An airspeed that changes by at most 10 kt/s moves by up to 0.2 kt in that time. How far the signal moves while the value travels is not in it. It is never shown as more than the range of the signal.',
    input: { screen: 'signals', label: 'Fastest change' },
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
  return `${plain(worst)} ms for other frames, ${r.byEstimate ? 'by estimate' : 'a proven bound without bus errors'}`;
}

/** The end-to-end delay to one receiver worked through with its own numbers, and the margin when there is a limit. */
export function delaySteps(r: ReceiverDelay): Step[] {
  const { path, sampling: s, specifiedMs: d } = r;
  const tr = s.sampleMs?.worst;
  const k = s.methodMs && s.choice.method?.delay.worst;
  const steps: Step[] = [
    ['Specified delay', d === undefined ? 'Not set' : `${plain(d)} ms`],
    ['Wait for the bus', accessText(r)],
    ['Transmission Time', `${transmissionText(path)} = ${plain(r.frameMs)} ms`],
    ['Receiver period', tr === undefined ? (s.rateInvalid ? 'Invalid input' : 'Not configured') : `1000 / ${s.rateHz} Hz = ${plain(tr)} ms`],
    ['Reconstruction', k === undefined ? `${s.choice.method ? 'Invalid input, ' : ''}${methodLabel(s.choice)}`
      : k === 0 ? `0 ms, ${methodLabel(s.choice)}`
        : `${coefficient(k)} × ${tr === undefined ? `at least ${plain(s.spacingMs.worst)}` : `(${plain(path.periodMs)} + ${plain(tr)})`} = ${tr === undefined ? 'at least ' : ''}${plain(s.methodMs!.worst)} ms, ${methodLabel(s.choice)}`],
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

/** What an error figure rests on. */
export interface ErrorBasis {
  signal: Signal;
  method: SamplingMethod;
  spacingMs: number;
  error: ValueError;
  /** The receiver's rate is not set, so the samples may be further apart. */
  provisional?: boolean;
}

export const errorBasis = (r: ReceiverDelay): ErrorBasis | undefined =>
  (r.error && r.sampling.choice.method ? { signal: r.path.signal, method: r.sampling.choice.method, spacingMs: r.sampling.spacingMs.worst, error: r.error, provisional: r.errorProvisional } : undefined);

const withUnit = (n: number, unit: string | undefined) => `${coefficient(n)}${unit ? ` ${unit}` : ''}`;
const fastest = (s: Signal) => `${coefficient(s.maxRate!)} ${perSecond(s.unit)}`;

/** The error in plain words, for a reader who has not met it before. */
export function errorText({ signal: s, method, spacingMs, error, provisional }: ErrorBasis): string {
  const range = spanOf(s);
  const move = (s.maxRate! * spacingMs) / 1000;
  const most = range !== undefined && move > range ? `${withUnit(range, s.unit)}, its whole range,` : withUnit(move, s.unit);
  return `Between two samples up to ${coefficient(spacingMs)} ms apart, ${s.name} can move by up to ${most} at ${fastest(s)}. `
    + `With ${method.label}, the value used is off by up to ${withUnit(error.worst, s.unit)}, and by ${withUnit(error.nominal, s.unit)} on average while it changes that fast.`
    + (provisional ? ' The receiver rate is not set, so only the frame rate is counted and the error may be larger.' : '');
}

/** The error of one receiver worked through with its own numbers, or the reason there is none. */
export function errorSteps(r: ReceiverDelay): Step[] {
  const b = errorBasis(r);
  if (!b) return [['Result', r.errorGap?.text ?? 'Not available']];
  const { signal: s, method, error } = b;
  const { order, nominal, worst } = method.error;
  const range = spanOf(s);
  const delta = coefficient(b.spacingMs / 1000);
  const tr = r.sampling.sampleMs?.worst;
  const bend = order === 2 ? sharpestBend(s) : undefined;
  const f = s.bandwidthHz === undefined ? '' : coefficient(s.bandwidthHz);
  const line = (c: number, value: number, pct: number | undefined, capped: boolean) => {
    const whole = bend ? c * bend.value * (b.spacingMs / 1000) ** 2 : c * s.maxRate! * (b.spacingMs / 1000);
    const share = pct === undefined ? '' : `, ${coefficient(pct)}% of its range`;
    return `${coefficient(c)} × ${coefficient(bend ? bend.value : s.maxRate!)} × ${delta}${bend ? '²' : ''} = ${withUnit(whole, s.unit)}${capped ? `, but no more than its range, ${withUnit(value, s.unit)}` : share}`;
  };
  return [
    ['Fastest change S', fastest(s)],
    ['Longest time between samples Δ', tr === undefined ? `${delta} s, the frame period. The receiver rate is not configured, so it may be longer` : `${delta} s, ${plain(r.path.periodMs)} ms between frames + ${plain(tr)} ms between readings, which are not in step`],
    ...(bend ? [
      ['Bandwidth f', `${f} Hz`],
      ['Sharpest bend b', bend.by === 'rate' ? `2π × f × S = 2π × ${f} × ${coefficient(s.maxRate!)} = ${coefficient(bend.value)} ${perSecond(s.unit)} in a second`
        : `(2π × f)² × half the range = (2π × ${f})² × ${coefficient(range! / 2)} = ${coefficient(bend.value)} ${perSecond(s.unit)} in a second, which is less than 2π × f × S`],
    ] as Step[] : []),
    ['Method', `${methodLabel(r.sampling.choice)}: c = ${coefficient(nominal)} on average, ${coefficient(worst)} at most`],
    ['Formula', bend ? 'c × b × Δ²' : 'c × S × Δ'],
    ['Average value error', line(nominal, error.nominal, error.nominalPct, error.nominalCapped)],
    ['Largest value error', line(worst, error.worst, error.worstPct, error.worstCapped)],
    ...(method.delay.worst > 0 ? [['Compared with', 'The signal at the earlier time that the value stands for. How old the value is counts as reconstruction delay, not here.'] as Step] : []),
  ];
}

/** One part of a delay as it can be shown: a figure, or the words for why there is none. */
export type PartValue = { nominal: number; worst: number; atLeast?: boolean } | { none: 'No limit' | 'Not set' | 'Not configured' | 'Unknown method' | 'Invalid input' };

export function partOf(r: ReceiverDelay, part: DelayPart | 'bus'): PartValue {
  const { sampling: s } = r;
  switch (part) {
    case 'specified': return r.specifiedMs === undefined ? { none: 'Not set' } : { nominal: r.specifiedMs, worst: r.specifiedMs };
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
