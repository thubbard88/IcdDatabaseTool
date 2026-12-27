import type { AnalogChannel, AnalogEnd, AnalogReceiverEnd, Basis, Bus, Message, Project, Realization, SamplingMethod, Signal, StatedSpan } from '../../core/model/types';
import { analogItems, type AnalogItem } from './analog';
import { isLimit } from './analogPolicy';
import { against, hasDelay, NO_SPECIFIED_DELAY, slowText, tooSlow, type Outcome } from './endToEndDelay';
import { analogEndFaults, delayFaults, invalidInput, isPositive, limitFaults, samplingFaults } from './inputFaults';
import { receiversOf } from './connections';
import { deviceById } from './routing';
import { errorGap, methodChoice, methodLabel, spacing, STANDARD_METHODS, valueError, type ErrorGap, type Span, type ValueError } from './sampling';

/**
 * Delay of an analog channel, from the source having a new value to one
 * receiver using it. It starts with the specified delay of the source, as on a
 * bus: until the value is handed to the converter, so the wait for the next
 * update is inside it. A source without a converter has no output buffer. Its
 * specified delay lasts until the value shows at its output, so its response is
 * inside it. Neither is added again, only held against the specified delay: see
 * `slow`. Each sampler's wait is counted once, and a hold adds no delay: its
 * effect is the error in the value, worked with the periods of all samplers.
 */

export type DelayKey =
  | 'specified' | 'sourceTransfer' | 'sourceConvert' | 'settle' | 'sourceFilter' | 'hold'
  | 'filter' | 'mux' | 'acquire' | 'sample' | 'convert' | 'transfer' | 'read' | 'method' | 'response';

export interface DelayTerm {
  key: DelayKey;
  end: 'source' | 'receiver';
  device: string;
  label: string;
  /** Absent when it is not known. */
  ms?: Span;
  /** Where the figure comes from. 'derived' is worked out from a stated rate or by definition. */
  basis?: Basis | 'derived';
  ref?: string;
  /** How it is worked out, or why it is what it is. */
  note?: string;
  /** What has to be filled in, in plain words. */
  missing?: string;
}

/** The columns of the end-to-end table that the terms fall under. */
export type DelayColumn = 'specified' | 'conversion' | 'receive' | 'method';
export const columnOf = (k: DelayKey): DelayColumn => (k === 'specified' ? 'specified' : k === 'sample' || k === 'read' ? 'receive' : k === 'method' || k === 'hold' ? 'method' : 'conversion');

export interface Schedule {
  end: 'source' | 'receiver';
  device: string;
  /** Known time needed in each period. */
  needMs: number;
  /** Absent when the rate is not stated. */
  periodMs?: number;
  over: boolean;
  missing: string[];
  text: string;
}

/** One channel to one receiver. `status`, `late` and the margins mean what they do for a path on a bus. */
export interface AnalogDelay extends Outcome {
  kind: 'analog';
  item: AnalogItem;
  channel: AnalogChannel;
  end: AnalogReceiverEnd;
  receiver: string;
  terms: DelayTerm[];
  schedules: Schedule[];
  /** Sum of what is known. Absent when overloaded. */
  knownMs?: Span;
  nominalMs?: number;
  worstMs?: number;
  /** Why the source cannot meet the specified delay, with both numbers. */
  slow?: string;
  missing: string[];
  /** Worst figures that are not datasheet limits, by name. */
  estimates: string[];
  /** Time between two values that get through every sampler in the chain. */
  spacingMs?: Span;
  error?: ValueError;
  /** The method the error is worked with. Into a load it is the output's own hold. */
  errorMethod?: SamplingMethod;
  errorGap?: ErrorGap;
}

/** A channel, judged by its slowest receiver as a whole. */
export interface AnalogPath extends Outcome {
  kind: 'analog';
  signal: Signal;
  message: Message;
  realization: Realization;
  bus: Bus;
  channel: AnalogChannel;
  slow?: string;
  results: AnalogDelay[];
  governing?: AnalogDelay;
}

const figure = (n: number) => String(Number(n.toPrecision(6)));
const spanOf = (s: StatedSpan): Span => ({ nominal: s.nominal ?? s.worst, worst: s.worst });
const periodOf = (hz: number | undefined) => (isPositive(hz) ? 1000 / hz : undefined);

/** Why the source cannot meet the specified delay, or undefined when it can or that is not known. */
function slowSource({ channel: { source }, signal }: AnalogItem): string | undefined {
  const d = signal?.latencyMs;
  if (!isPositive(d)) return undefined;
  if (source.kind === 'converter') return tooSlow(d, source.updateRateHz) ? slowText(d, source.updateRateHz!) : undefined;
  const response = source.responseMs?.worst;
  return response !== undefined && response > d + 1e-9 ? `${source.device} takes up to ${figure(response)} ms to respond. That is longer than the specified delay of ${d} ms.` : undefined;
}

const HOLD = STANDARD_METHODS.find((m) => m.id === 'zoh')!;

export function analogDelay(p: Project, item: AnalogItem, end: AnalogReceiverEnd): AnalogDelay {
  const { channel, signal } = item;
  const { source } = channel;
  const terms: DelayTerm[] = [];
  const add = (key: DelayKey, side: DelayTerm['end'], label: string, t: Omit<DelayTerm, 'key' | 'end' | 'device' | 'label'>) =>
    void terms.push({ key, end: side, device: side === 'source' ? source.device : end.device, label, ...t });
  const faults = { source: analogEndFaults(source), receiver: analogEndFaults(end) };
  /** What is wrong with a stored figure, by the field it is in. */
  const invalid = (side: DelayTerm['end'], field: string) => {
    const bad = faults[side].find((x) => x.field === field || x.field.startsWith(`${field}.`));
    return bad && invalidInput(bad);
  };
  const stated = (key: DelayKey, side: DelayTerm['end'], label: string, field: string, s: StatedSpan | undefined) => {
    const who = side === 'source' ? source.device : end.device;
    const missing = invalid(side, field) ?? (s ? undefined : `${label.toLowerCase()} of ${who} is not stated`);
    if (missing || !s) add(key, side, label, { missing });
    else add(key, side, label, { ms: spanOf(s), basis: s.basis, ref: s.ref });
  };
  const wait = (key: DelayKey, side: DelayTerm['end'], label: string, hz: number | undefined, missing: string) => {
    const T = periodOf(hz);
    if (T === undefined) add(key, side, label, { missing });
    else add(key, side, label, { ms: { nominal: T / 2, worst: T }, basis: 'derived', note: `Half of, and all of, 1000 / ${hz} Hz = ${figure(T)} ms` });
  };
  const filter = (key: DelayKey, side: DelayTerm['end'], label: string, e: AnalogEnd, required: boolean) => {
    const f = e.filter;
    const missing = (what: string) => add(key, side, label, { missing: `${what} of ${e.device} is not stated` });
    if (!f) return required ? missing(label.toLowerCase()) : undefined;
    if (f.response === 'none') return add(key, side, label, { ms: { nominal: 0, worst: 0 }, basis: 'derived', note: 'No filter' });
    if (f.response === 'butterworth' && f.order === 1) {
      const bad = invalid(side, 'filter.cutoffHz');
      if (bad) return add(key, side, label, { missing: bad });
      if (!f.cutoffHz) return missing(`${label.toLowerCase()} cutoff`);
      const ms = 1000 / (2 * Math.PI * f.cutoffHz.value);
      return add(key, side, label, { ms: { nominal: ms, worst: ms }, basis: f.cutoffHz.basis, ref: f.cutoffHz.ref, note: `Low-frequency group delay, 1000 / (2π × ${f.cutoffHz.value} Hz)` });
    }
    return stated(key, side, `${label} delay`, 'filter.delayMs', f.delayMs);
  };

  const specifiedMs = signal?.latencyMs;
  const limits = signal ? limitFaults(signal) : [];
  const badDelay = limits.find((x) => x.field === 'latencyMs');
  const badLimit = limits.find((x) => x.field === 'endToEndMs');
  if (badDelay) add('specified', 'source', 'Specified delay', { missing: invalidInput(badDelay) });
  else if (specifiedMs === undefined) add('specified', 'source', 'Specified delay', { missing: NO_SPECIFIED_DELAY });
  else add('specified', 'source', 'Specified delay', { ms: { nominal: specifiedMs, worst: specifiedMs }, basis: 'derived', note: `Stated for the signal. ${source.kind === 'converter' ? 'The wait for the next update' : 'The response of the source'} is inside it.` });
  const Tu = source.kind === 'converter' ? periodOf(source.updateRateHz) : undefined;
  // Its wait is inside the specified delay, but the spacing of the samples still rests on it.
  const openUpdate = source.kind === 'converter' && Tu === undefined;
  // Nor can the specified delay be relied on while what it has to cover cannot be right.
  const badSource = invalid('source', source.kind === 'converter' ? 'updateRateHz' : 'responseMs');
  if (source.kind === 'converter') {
    stated('sourceTransfer', 'source', 'Transfer to the converter', 'transferMs', source.transferMs);
    stated('sourceConvert', 'source', 'Conversion', 'convertMs', source.convertMs);
    stated('settle', 'source', 'Settling', 'settleMs', source.settleMs);
    filter('sourceFilter', 'source', 'Reconstruction filter', source, true);
    add('hold', 'source', 'Zero-order hold', { ms: { nominal: 0, worst: 0 }, basis: 'derived', note: 'A hold adds no delay. Its effect is an error in the value.' });
  } else {
    filter('sourceFilter', 'source', 'Filter', source, false);
  }

  const device = deviceById(p, end.device);
  const choice = methodChoice(p, device);
  const converter = end.kind === 'converter';
  const Ts = converter ? periodOf(end.sampleRateHz) : undefined;
  const readHz = device?.sampling?.rateHz;
  const [badRead] = samplingFaults(device);
  const free = converter && end.trigger === 'free-running';
  const Tr = free ? periodOf(readHz) : undefined;
  const periods = [Tu, Ts, Tr].filter((x) => x !== undefined);
  const spacingMs = periods.length ? spacing(periods) : undefined;
  if (converter) {
    filter('filter', 'receiver', 'Anti-alias filter', end, true);
    if (end.channelsInScan === 1) add('mux', 'receiver', 'Multiplexer settling', { ms: { nominal: 0, worst: 0 }, basis: 'derived', note: 'The converter is not multiplexed' });
    else if (invalid('receiver', 'channelsInScan')) add('mux', 'receiver', 'Multiplexer settling', { missing: invalid('receiver', 'channelsInScan') });
    else if (end.channelsInScan === undefined && !end.muxMs) add('mux', 'receiver', 'Multiplexer settling', { missing: `number of channels sharing the converter of ${end.device} is not stated` });
    else stated('mux', 'receiver', 'Multiplexer settling', 'muxMs', end.muxMs);
    stated('acquire', 'receiver', 'Acquisition', 'acquireMs', end.acquireMs);
    wait('sample', 'receiver', 'Sampling wait', end.sampleRateHz, invalid('receiver', 'sampleRateHz') ?? `sample rate of ${end.device} is not stated`);
    stated('convert', 'receiver', 'Conversion', 'convertMs', end.convertMs);
    stated('transfer', 'receiver', 'Transfer to software', 'transferMs', end.transferMs);
    if (!end.trigger) add('read', 'receiver', 'Software read wait', { missing: `what starts the conversion in ${end.device} is not stated` });
    else if (free) wait('read', 'receiver', 'Software read wait', readHz, badRead ? invalidInput(badRead) : `${end.device} sampling rate is not configured`);
    else add('read', 'receiver', 'Software read wait', { ms: { nominal: 0, worst: 0 }, basis: 'derived', note: 'Converted inside the software cycle, so the sampling wait is the only one' });
    const { method } = choice;
    const [badDelay] = method ? delayFaults(method) : [];
    if (!method) add('method', 'receiver', 'Reconstruction', { missing: `${end.device} uses sampling method "${choice.id}", which no longer exists` });
    else if (badDelay) add('method', 'receiver', 'Reconstruction', { missing: `${invalidInput(badDelay)}. ${end.device} uses it` });
    else {
      const zero = method.delay.worst === 0;
      if (openUpdate && !zero) add('method', 'receiver', 'Reconstruction', { missing: badSource ?? `update rate of ${source.device} is not stated` });
      else if (spacingMs === undefined && !zero) add('method', 'receiver', 'Reconstruction', { missing: `sample spacing at ${end.device} is not known` });
      else add('method', 'receiver', 'Reconstruction', { ms: { nominal: method.delay.nominal * (spacingMs?.nominal ?? 0), worst: method.delay.worst * (spacingMs?.worst ?? 0) }, basis: 'derived', note: `${methodLabel(choice)}${zero ? '. It adds no delay.' : `, ${figure(method.delay.worst)} × ${periods.length > 1 ? `(${periods.map(figure).join(' + ')})` : figure(spacingMs!.worst)} ms at worst`}` });
    }
  } else {
    stated('response', 'receiver', 'Response', 'responseMs', end.responseMs);
    filter('filter', 'receiver', 'Filter', end, false);
  }

  const schedules: Schedule[] = [];
  const worst = (key: DelayKey) => terms.find((t) => t.key === key)?.ms?.worst;
  const schedule = (side: Schedule['end'], dev: string, parts: [string, number | undefined][], times: number | undefined, periodMs: number | undefined, rate: string) => {
    const one = parts.reduce((n, [, x]) => n + (x ?? 0), 0);
    const needMs = one * (times ?? 1);
    const missing = [...parts.filter(([, x]) => x === undefined).map(([name]) => name), ...(times === undefined ? ['channels in the scan'] : []), ...(periodMs === undefined ? [rate] : [])];
    schedules.push({
      end: side, device: dev, needMs, periodMs, missing, over: periodMs !== undefined && needMs > periodMs * (1 + 1e-9),
      text: `${times !== undefined && times > 1 ? `${times} × ${figure(one)} = ` : ''}${figure(needMs)} ms${periodMs === undefined ? '' : ` of ${figure(periodMs)} ms`}`,
    });
  };
  if (source.kind === 'converter') schedule('source', source.device, [['transfer', worst('sourceTransfer')], ['conversion', worst('sourceConvert')]], 1, Tu, 'update rate');
  if (converter) schedule('receiver', end.device, [['multiplexer settling', worst('mux')], ['acquisition', worst('acquire')], ['conversion', worst('convert')]], end.channelsInScan, Ts, 'sample rate');

  const missing = [...new Set([...(badSource ? [badSource] : []), ...terms.flatMap((t) => (t.missing ? [t.missing] : [])), ...(badLimit ? [invalidInput(badLimit)] : [])])];
  const estimates = terms.filter((t) => t.basis && t.basis !== 'derived' && !isLimit(t.basis)).map((t) => `${t.label.toLowerCase()} of ${t.device} (${t.basis})`);
  const overloaded = schedules.some((s) => s.over);
  const sum = (of: keyof Span) => terms.reduce((n, t) => n + (t.ms?.[of] ?? 0), 0);
  const knownMs = overloaded ? undefined : { nominal: sum('nominal'), worst: sum('worst') };
  const complete = !!knownMs && !missing.length;
  // Into a load the last sampler is the output's own hold. With no sampler at all there is no error from sampling.
  const method = converter ? choice.method : HOLD;
  const gap: ErrorGap | undefined = spacingMs === undefined ? { text: source.kind === 'direct' && !converter ? 'Nothing on this path samples the signal.' : 'No sample rate is stated.' }
    : openUpdate || missing.some((x) => /rate|what starts/.test(x)) ? { text: 'A sample rate on this path is not stated.' } : signal ? errorGap(method, signal) : { text: 'The signal no longer exists.' };
  return {
    kind: 'analog', item, channel, end, receiver: end.device, terms, schedules, knownMs, missing, estimates, spacingMs, slow: slowSource(item),
    status: overloaded ? 'overloaded' : !complete ? 'incomplete' : estimates.length ? 'estimated' : 'bounded',
    byEstimate: estimates.length > 0,
    nominalMs: complete ? knownMs.nominal : undefined,
    worstMs: complete ? knownMs.worst : undefined,
    ...against(signal?.endToEndMs, knownMs?.worst, complete), ...(badLimit ? { knownMarginMs: undefined, marginMs: undefined, late: overloaded } : {}),
    error: gap || !signal || spacingMs === undefined ? undefined : valueError(method, signal, spacingMs.worst), errorMethod: method, errorGap: gap,
  };
}

const known = (r: AnalogDelay) => r.knownDelayMs ?? Infinity;

/** Every channel whose message and signal exist, with a result for each receiver that routing delivers to. */
export function analogPaths(p: Project): AnalogPath[] {
  return analogItems(p).flatMap((item): AnalogPath[] => {
    const { channel, realization, bus, message, signal } = item;
    if (!message || !signal) return [];
    const reached = receiversOf(p, realization);
    const results = channel.receivers.filter((r) => reached.includes(r.device)).map((r) => analogDelay(p, item, r));
    const governing = results.reduce<AnalogDelay | undefined>((a, b) => (a && known(a) >= known(b) ? a : b), undefined);
    const base = { kind: 'analog' as const, signal, message, realization, bus, channel, limitMs: signal.endToEndMs, slow: slowSource(item), results, governing };
    if (!governing) return [{ ...base, status: 'incomplete', byEstimate: false, late: false, knownDelayMs: isPositive(signal.latencyMs) ? signal.latencyMs : 0 }];
    // One receiver with a missing input leaves the channel open, because that receiver may be the slowest.
    const open = governing.status !== 'overloaded' && results.some((r) => r.status === 'incomplete');
    return [{
      ...base, status: open ? 'incomplete' : governing.status, byEstimate: governing.byEstimate, late: governing.late,
      knownDelayMs: governing.knownDelayMs, knownMarginMs: governing.knownMarginMs, marginMs: open ? undefined : governing.marginMs,
    }];
  });
}

/** Paths of signals with a specified delay or an end-to-end limit, as they are chosen on a bus. */
export const timedPaths = (paths: AnalogPath[]) => paths.filter((x) => hasDelay(x.signal));

export const analogDelays = (paths: AnalogPath[]): AnalogDelay[] => paths.flatMap((x) => x.results);

/** Worst figures added up by the columns of the end-to-end table. Undefined where a term of that column is not known. */
export function columnTotals(r: AnalogDelay): Record<DelayColumn, number | undefined> {
  const out: Record<DelayColumn, number | undefined> = { specified: 0, conversion: 0, receive: 0, method: 0 };
  for (const t of r.terms) { const c = columnOf(t.key); const n = out[c]; out[c] = n === undefined || !t.ms ? undefined : n + t.ms.worst; }
  return out;
}
