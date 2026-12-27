import type { AnalogChannel, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from './model/types';
import { conversionOf } from './analog';
import { errorBudget } from './analogBudget';
import { channelsOf } from './analogPolicy';
import { assess, codeSpan, representable } from './encoding';
import { rangeText, rateText } from './fieldDetails';
import { frameName, frameSignals, layoutSignals, placeOf } from './frames';
import { isPositive } from './inputFaults';
import { isNumeric, readNumber } from './newSignal';
import { busByName, realizationsOf } from './routing';
import { slowText, tooSlow } from './endToEndDelay';
import { marginText, type TimingPath, type untimed } from './timing';

/**
 * What a signal needs, the logical layer, against what each bus delivers, the
 * physical one. The two are set apart on purpose, so nothing here changes
 * either: it says in words whether one meets the other. It uses the same
 * limits as Checks, so the two never disagree.
 */

export type Verdict = 'meets' | 'fails' | 'unknown';

export interface ValueRow {
  key: 'rate' | 'range' | 'resolution' | 'error' | 'values' | 'latency';
  label: string;
  /** What is delivered. Undefined when the data does not say. */
  sent?: string;
  verdict: Verdict;
  /** The verdict in words. */
  text: string;
}

export interface Delivery {
  key: string;
  realization: Realization;
  /** Absent for an analog channel. */
  frame?: Frame;
  channel?: AnalogChannel;
  /** "CAN-A", "A429-TX3, label 206" */
  at: string;
  rows: ValueRow[];
}

export const plainNumber = (n: number, digits = 9) => String(Number(n.toPrecision(digits))).replace('-', '−');
const withUnit = (text: string, s: Signal) => text + (s.unit ? ` ${s.unit}` : '');

/** The required step as a number. Undefined when none is stated. */
export function neededStep(s: Signal): number | undefined {
  const n = readNumber(s.resolution ?? '');
  return n !== undefined && n > 0 ? n : undefined;
}

export const NEEDS: { key: string; label: string; of: (s: Signal) => string | undefined }[] = [
  { key: 'rate', label: 'Rate', of: rateText },
  { key: 'range', label: 'Range', of: rangeText },
  { key: 'resolution', label: 'Resolution', of: (s) => (s.resolution ? withUnit(s.resolution, s) : undefined) },
  { key: 'accuracy', label: 'Accuracy', of: (s) => (s.accuracy === undefined ? undefined : withUnit(`±${s.accuracy}`, s)) },
  { key: 'latency', label: 'Specified delay', of: (s) => (s.latencyMs === undefined ? undefined : `${s.latencyMs} ms`) },
  { key: 'endToEnd', label: 'End-to-end limit', of: (s) => (s.endToEndMs === undefined ? undefined : `${s.endToEndMs} ms`) },
];
/** What the signal needs, as rows. Undefined where nothing is stated. */
export const needsOf = (s: Signal) => NEEDS.filter((n) => isNumeric(s.type) || (n.key !== 'resolution' && n.key !== 'accuracy')).map((n) => ({ ...n, value: n.of(s) }))
  // An end-to-end limit is optional, so one that is not given is nothing to point out.
  .filter((n) => n.key !== 'endToEnd' || n.value !== undefined);

function rateRow(s: Signal, f: Frame): ValueRow {
  const row = { key: 'rate' as const, label: 'Send rate', sent: `${f.rateHz} Hz` };
  if (!isPositive(f.rateHz)) return { ...row, verdict: 'unknown', text: 'Its rate is not valid. It must be above zero.' };
  if (!s.onChange && isPositive(s.rateHz) && f.rateHz < s.rateHz) return { ...row, verdict: 'fails', text: `Does not meet the need: slower than ${s.rateHz} Hz.` };
  if (tooSlow(s.latencyMs, f.rateHz)) return { ...row, verdict: 'fails', text: `Does not meet the need: ${slowText(s.latencyMs!, f.rateHz)}` };
  if (s.latencyMs !== undefined && !isPositive(s.latencyMs)) return { ...row, verdict: 'unknown', text: 'Its specified delay is not valid. It must be above zero.' };
  if (s.onChange) return { ...row, verdict: 'meets', text: 'It is required on change, so there is no rate to compare with.' };
  if (!isPositive(s.rateHz)) return { ...row, verdict: 'unknown', text: 'No required rate is stated.' };
  return { ...row, verdict: 'meets', text: f.rateHz === s.rateHz ? `Meets the ${s.rateHz} Hz required.` : `Meets the need: faster than ${s.rateHz} Hz.` };
}

function resolutionRow(s: Signal, step: number, text: string): ValueRow {
  const row = { key: 'resolution' as const, label: 'Resolution', sent: withUnit(text, s) };
  const need = neededStep(s);
  if (need === undefined) return { ...row, verdict: 'unknown', text: 'No required resolution is stated.' };
  const needed = withUnit(plainNumber(need), s);
  if (step > need * (1 + 1e-9)) return { ...row, verdict: 'fails', text: `Does not meet the need: coarser than ${needed}.` };
  return { ...row, verdict: 'meets', text: step < need * (1 - 1e-9) ? `Meets the need: finer than ${needed}.` : `Meets the ${needed} required.` };
}

function encodingRows(s: Signal, layout: Layout | undefined, field: LayoutField | undefined, c: CodeField | undefined): ValueRow[] {
  const number = isNumeric(s.type);
  const unplaced = !layout ? 'This frame has no bit layout yet, so nothing says how it is encoded.' : !field ? 'It has no place in the layout of this frame yet.' : 'The field has no scaling recorded.';
  if (!layout || !field || !c) {
    return (number ? [['range', 'Range it can hold'], ['resolution', 'Resolution']] as const : [['values', 'Values']] as const).map(([key, label]) => ({ key, label, verdict: 'unknown', text: unplaced }));
  }
  const { width } = codeSpan(layout, field, c);
  const got = assess(s, layout, field, c);
  if (!number) {
    return [{
      key: 'values', label: 'Values', sent: `${width} ${width === 1 ? 'bit' : 'bits'}`, verdict: got.status === 'fits' ? 'meets' : got.status === 'fails' ? 'fails' : 'unknown',
      text: got.status === 'fits' ? 'Holds every value.' : got.status === 'fails' ? `Does not meet the need: ${got.reasons.join('; ')}.` : `Not checked: ${got.reasons.join('; ')}.`,
    }];
  }
  const holds = c.scale === 0 ? undefined : representable(c, width);
  if (!holds) return [{ key: 'range', label: 'Range it can hold', verdict: got.status === 'fails' ? 'fails' : 'unknown', text: `${got.reasons.join('; ')}.` }];
  const float = !/^[ui]/.test(c.raw);
  const slack = Math.abs(c.scale ?? 1) * 1e-6;
  const range = { key: 'range' as const, label: 'Range it can hold', sent: float ? `Any value a ${width}-bit float holds` : withUnit(`${plainNumber(holds.min)} to ${plainNumber(holds.max)}`, s) };
  const clash = got.reasons.filter((x) => x.startsWith('count '));
  const rangeRow: ValueRow = s.min === undefined || s.max === undefined ? { ...range, verdict: 'unknown', text: 'No required range is stated.' }
    : s.min < holds.min - slack || s.max > holds.max + slack ? { ...range, verdict: 'fails', text: `Does not meet the need: it cannot hold all of ${rangeText(s)}.` }
    : clash.length ? { ...range, verdict: 'fails', text: `Does not meet the need: ${clash.join('; ')}.` }
    : { ...range, verdict: 'meets', text: `Holds the ${rangeText(s)} required.` };
  const step = Math.max(holds.step(s.min ?? 1), holds.step(s.max ?? 1));
  // A sender rounds to the nearest count, so half a step is the most that encoding alone adds.
  const error = step / 2;
  const tidy = (n: number) => (float ? `about ${plainNumber(n, 2)}` : plainNumber(n));
  const errorRow = { key: 'error' as const, label: 'Rounding error', sent: withUnit(float ? `about ±${plainNumber(error, 2)}` : `±${plainNumber(error)}`, s) };
  return [
    rangeRow, resolutionRow(s, step, tidy(step)),
    s.accuracy === undefined ? { ...errorRow, verdict: 'unknown', text: 'No required accuracy is stated.' }
      : error > s.accuracy * (1 + 1e-9) ? { ...errorRow, verdict: 'fails', text: `Does not meet the need: rounding alone is more than ±${withUnit(String(s.accuracy), s)}.` }
      : { ...errorRow, verdict: 'meets', text: `Within the ±${withUnit(String(s.accuracy), s)} required. Sensor and sampling errors come on top.` },
  ];
}

export function frameRows(s: Signal, f: Frame): ValueRow[] {
  const place = placeOf(f.layout, s.id);
  return [rateRow(s, f), ...encodingRows(s, f.layout, place?.field, place?.code)];
}

function channelRows(s: Signal, c: AnalogChannel): ValueRow[] {
  const rows: ValueRow[] = [{ key: 'rate', label: 'Send rate', sent: 'Continuous', verdict: 'meets', text: 'A voltage or current has no send rate. Each receiver samples it.' }];
  const [lo, hi] = c.scaling ? [c.scaling.engLow, c.scaling.engHigh].sort((a, b) => a - b) : [];
  const range = { key: 'range' as const, label: 'Range it is scaled for' };
  if (lo === undefined || hi === undefined) rows.push({ ...range, verdict: 'unknown', text: 'Its scaling is not stated.' });
  else {
    const sent = withUnit(`${plainNumber(lo)} to ${plainNumber(hi)}`, s);
    const slack = (hi - lo) * 1e-9;
    rows.push(s.min === undefined || s.max === undefined ? { ...range, sent, verdict: 'unknown', text: 'No required range is stated.' }
      : s.min < lo - slack || s.max > hi + slack ? { ...range, sent, verdict: 'fails', text: `Does not meet the need: it does not cover ${rangeText(s)}.` }
      : { ...range, sent, verdict: 'meets', text: `Covers the ${rangeText(s)} required.` });
  }
  for (const e of [c.source, ...c.receivers]) {
    if (e.kind !== 'converter') continue;
    const step = conversionOf(c, e)?.step;
    rows.push({ ...(step === undefined ? { key: 'resolution' as const, verdict: 'unknown' as const, text: 'Its converter or scaling is not fully stated.' } : resolutionRow(s, step, plainNumber(step, 4))), label: `Resolution at ${e.device}` });
  }
  for (const r of c.receivers) {
    const b = errorBudget(c, r, s);
    const verdict = b.result === 'pass' ? 'meets' : b.result === 'fails' || b.result === 'over' ? 'fails' : 'unknown';
    rows.push({
      key: 'error', label: `Error at ${r.device}`, ...(b.worst.eng === undefined ? {} : { sent: withUnit(`±${plainNumber(b.worst.eng, 3)}${b.complete ? '' : ' or more'}`, s) }), verdict,
      text: verdict === 'meets' ? `Within the ±${withUnit(String(b.limit), s)} required.` : verdict === 'fails' ? `Does not meet the need: more than ±${withUnit(String(b.limit), s)} at the worst case.`
        : b.result === 'estimate' ? `Within ±${withUnit(String(b.limit), s)} by estimate, which is not proven.` : b.result === 'no-limit' ? 'No required accuracy is stated.' : 'Some of its error terms are not stated.',
    });
  }
  return rows;
}

/** The slowest delay on a frame, against the end-to-end limit when there is one, or why it is not known. Undefined when the signal has no delay to show, or the frame is only an example. */
export function latencyRow(paths: TimingPath[], s: Signal, d: Delivery, skipped: ReturnType<typeof untimed> = []): ValueRow | undefined {
  const t = paths.find((x) => x.signal.id === s.id && x.realization.id === d.realization.id && x.frame.id === d.frame?.id);
  if (!t) {
    const why = skipped.find((x) => x.signal.id === s.id && x.realization.id === d.realization.id && x.frame.id === d.frame?.id)?.reason;
    return why ? { key: 'latency', label: 'Slowest arrival', verdict: 'unknown', text: `Not worked out: ${why}.` } : undefined;
  }
  const { limitMs } = t;
  const verdict: Verdict = t.late ? 'fails' : t.status === 'bounded' && limitMs !== undefined ? 'meets' : 'unknown';
  return {
    key: 'latency', label: 'Slowest arrival', verdict,
    ...(t.status === 'overloaded' ? {} : { sent: `${t.knownDelayMs!.toFixed(1)} ms${t.status === 'incomplete' ? ' or more' : ''}` }),
    text: t.status === 'overloaded' ? 'No limit can be put on it, because the bus is overloaded.' : verdict === 'fails' ? `Does not meet the need: the end-to-end limit is ${limitMs} ms. ${marginText(t)}.` : verdict === 'meets' ? `Within the ${limitMs} ms required.`
      : t.status === 'incomplete' ? 'Not complete yet. Timing says what is missing.' : limitMs !== undefined ? 'Within the limit by estimate, which is not proven.' : `No end-to-end limit is set, so there is nothing to compare it with.${t.byEstimate ? ' It is an estimate.' : ''}`,
  };
}

/** Everywhere the message puts the signal on a bus, real ones first. */
export function deliveriesOf(p: Project, messageId: string, s: Signal): Delivery[] {
  const all = realizationsOf(p, messageId, true).flatMap((r): Delivery[] => {
    const bus = busByName(p, r.bus);
    return [
      ...r.frames.filter((f) => frameSignals(p, r, f).signalIds.includes(s.id) || layoutSignals(f.layout).includes(s.id)).map((f): Delivery => {
        const name = frameName(bus, f);
        return { key: f.id, realization: r, frame: f, at: `${r.bus}${name ? `, ${name}` : ''}`, rows: frameRows(s, f) };
      }),
      ...channelsOf(p, r).filter((c) => c.signalId === s.id).map((c): Delivery => ({ key: c.id, realization: r, channel: c, at: r.bus, rows: channelRows(s, c) })),
    ];
  });
  return [...all.filter((d) => !d.realization.example), ...all.filter((d) => d.realization.example)];
}

const SHORT: Record<ValueRow['key'], string> = { rate: 'Rate', range: 'Range', resolution: 'Resolution', error: 'Accuracy', values: 'Values', latency: 'Latency' };

/** One line for the table of signals. Examples are left out, as they are in Checks. Latency has its own screen. */
export function summaryOf(deliveries: Delivery[]): { verdict: Verdict; text: string } {
  const real = deliveries.filter((d) => !d.realization.example);
  if (!real.length) return { verdict: 'unknown', text: 'Not on a bus' };
  const short = real.flatMap((d) => [...new Set(d.rows.filter((r) => r.verdict === 'fails').map((r) => SHORT[r.key]))].map((what) => `${what} not met on ${d.at}`));
  if (short.length) return { verdict: 'fails', text: short.join('; ') };
  // An accuracy that was never asked for is not something left open about the bus.
  const open = real.filter((d) => d.rows.some((r) => r.verdict === 'unknown' && r.key !== 'error'));
  return open.length ? { verdict: 'unknown', text: `Not fully known on ${open.map((d) => d.at).join('; ')}` } : { verdict: 'meets', text: 'Met on every bus' };
}
