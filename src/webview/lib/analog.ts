import type { AnalogChannel, AnalogEnd, AnalogFilter, AnalogReceiverEnd, AnalogSourceEnd, Basis, Bus, Message, Project, Realization, Signal } from '../../core/model/types';
import { channelsOf, NOISE_PEAK_TO_PEAK } from './analogPolicy';
import { carriesChannels } from '../../core/protocols';
import { busByName, messageById, signalById } from './routing';

/**
 * Scaling, codes, resolution, loading, filters and fault behaviour of analog
 * channels. Pure. Electrical values are in the channel's unit throughout: V
 * for a voltage, mA for a current. A figure that cannot be worked out is
 * undefined, never zero.
 */

/** A channel with the records it refers to. Those that no longer exist are absent. */
export interface AnalogItem {
  channel: AnalogChannel;
  realization: Realization;
  bus: Bus;
  message?: Message;
  signal?: Signal;
}

/** Every channel on an analog link, in project order. Examples are left out, as they are from routing. */
export const analogItems = (p: Project): AnalogItem[] => p.realizations.filter((r) => !r.example).flatMap((realization) => {
  const bus = busByName(p, realization.bus);
  if (!bus || !carriesChannels(bus)) return [];
  return channelsOf(p, realization).map((channel) => ({ channel, realization, bus, message: messageById(p, realization.messageId), signal: signalById(p, channel.signalId) }));
});

export const unitOf = (c: Pick<AnalogChannel, 'quantity'>) => (c.quantity === 'voltage' ? 'V' : 'mA');

/** What each kind of end is called. */
export const endKind = (end: 'source' | 'receiver', e: Pick<AnalogEnd, 'kind'>) =>
  (end === 'source' ? (e.kind === 'converter' ? 'D/A output' : 'Analog source') : e.kind === 'converter' ? 'A/D input' : 'Analog load');

/** The least certain of several figures. */
const DOUBT: readonly Basis[] = ['datasheet', 'measured', 'assumed'];
export const weakest = (xs: Basis[]): Basis | undefined => (xs.length ? DOUBT[Math.max(...xs.map((x) => DOUBT.indexOf(x)))] : undefined);

/** Nearest whole number, ties away from zero. The generated code does the same. */
export const roundAway = (x: number) => { const n = Math.sign(x) * Math.floor(Math.abs(x) + 0.5); return n === 0 ? 0 : n; };

export interface Line {
  /** S: electrical units per engineering unit, with its sign. */
  slope: number;
  toElec: (eng: number) => number;
  toEng: (elec: number) => number;
}

/** The straight line through the two scaling points, or undefined when there is none. */
export function scalingLine(c: Pick<AnalogChannel, 'scaling'>): Line | undefined {
  const s = c.scaling;
  if (!s) return undefined;
  const slope = (s.elecHigh - s.elecLow) / (s.engHigh - s.engLow);
  if (!Number.isFinite(slope) || slope === 0) return undefined;
  return { slope, toElec: (e) => s.elecLow + (e - s.engLow) * slope, toEng: (x) => s.engLow + (x - s.elecLow) / slope };
}

export interface Codes {
  bits: number;
  min: number;
  max: number;
  low: number;
  high: number;
  /** One LSB in V or mA. */
  lsb: number;
  /** Code for an electrical value, held to the code range. */
  code: (elec: number) => number;
  /** The same before it is held, for a threshold that may lie outside. */
  rawCode: (elec: number) => number;
  /** The electrical value a code stands for. */
  elec: (code: number) => number;
}

/** Why a converter has no codes, or undefined when it does. */
export function converterProblem(e: AnalogEnd): string | undefined {
  if (!e.converter) return 'its bits and coding are not stated';
  if (!Number.isInteger(e.converter.bits) || e.converter.bits < 1 || e.converter.bits > 32) return `${e.converter.bits} bits is not a whole number from 1 to 32`;
  if (!e.range) return 'its range is not stated';
  if (!(e.range.high > e.range.low)) return 'the high end of its range is not above the low end';
  return undefined;
}

export function codesOf(e: AnalogEnd): Codes | undefined {
  if (e.kind !== 'converter' || converterProblem(e)) return undefined;
  const { bits, coding } = e.converter!;
  const { low, high } = e.range!;
  const lsb = (high - low) / 2 ** bits;
  const min = coding === 'unsigned' ? 0 : -(2 ** (bits - 1));
  const max = min + 2 ** bits - 1;
  const rawCode = (x: number) => roundAway((x - low) / lsb + min);
  return { bits, min, max, low, high, lsb, rawCode, code: (x) => Math.max(min, Math.min(max, rawCode(x))), elec: (c) => low + (c - min) * lsb };
}

export interface Conversion {
  codes: Codes;
  /** Engineering value = scale × code + offset, as in CodeField. */
  scale: number;
  offset: number;
  /** One LSB in engineering units. */
  step: number;
}

export function conversionOf(c: AnalogChannel, e: AnalogEnd): Conversion | undefined {
  const codes = codesOf(e);
  const line = scalingLine(c);
  if (!codes || !line) return undefined;
  const scale = codes.lsb / line.slope;
  // Written out rather than taken from toEng(), so that a symmetrical converter gives an offset of exactly zero.
  const offset = c.scaling!.engLow + (codes.low - c.scaling!.elecLow) / line.slope - codes.min * scale;
  return { codes, scale, offset: Math.abs(offset) < Math.abs(scale) * 1e-9 ? 0 : offset, step: Math.abs(scale) };
}

/** Codes a D/A output is held to: those of the signal's limits when it is clamped, otherwise its whole range. */
export function outputLimits(c: AnalogChannel, codes: Codes, signal: Signal | undefined): { min: number; max: number } {
  const line = scalingLine(c);
  if (!c.source.clamp || !line || signal?.min === undefined || signal.max === undefined) return { min: codes.min, max: codes.max };
  const ends = [codes.code(line.toElec(signal.min)), codes.code(line.toElec(signal.max))];
  return { min: Math.min(...ends), max: Math.max(...ends) };
}

/** Code a D/A output sends for an engineering value. */
export function commandCode(c: AnalogChannel, signal: Signal | undefined, eng: number): number | undefined {
  const codes = codesOf(c.source);
  const line = scalingLine(c);
  if (!codes || !line) return undefined;
  const { min, max } = outputLimits(c, codes, signal);
  return Math.max(min, Math.min(max, codes.rawCode(line.toElec(eng))));
}

/** The signal's range as electrical values, lowest first. */
export function validSpan(c: AnalogChannel, signal: Signal | undefined): { low: number; high: number } | undefined {
  const line = scalingLine(c);
  if (!line || signal?.min === undefined || signal.max === undefined) return undefined;
  const ends = [line.toElec(signal.min), line.toElec(signal.max)];
  return { low: Math.min(...ends), high: Math.max(...ends) };
}

/** An error term as an electrical value, or why it has none. */
export function termSize(e: AnalogEnd, t: { value: number; unit: string }): number | string {
  const unit = t.unit.replace('/°C', '');
  const size = Math.abs(t.value);
  if (unit === 'abs') return size;
  if (unit === 'LSB') {
    const codes = codesOf(e);
    return codes ? size * codes.lsb : e.kind === 'direct' ? 'an end with no converter has no LSB' : converterProblem(e)!;
  }
  if (!e.range) return 'its range is not stated';
  if (!(e.range.high > e.range.low)) return 'the high end of its range is not above the low end';
  return size * (e.range.high - e.range.low) * (unit === '%FS' ? 0.01 : 1e-6);
}

export interface NoiseStep {
  elec: number;
  /** Absent without scaling. */
  eng?: number;
}

/** The smallest change one sample shows above noise. Undefined when the noise is not stated. */
export function noiseFreeStep(c: AnalogChannel, e: AnalogEnd): NoiseStep | undefined {
  const codes = codesOf(e);
  const sigma = e.errors?.noise && termSize(e, e.errors.noise);
  if (!codes || typeof sigma !== 'number') return undefined;
  const elec = Math.max(codes.lsb, NOISE_PEAK_TO_PEAK * sigma);
  const line = scalingLine(c);
  return { elec, ...(line ? { eng: elec / Math.abs(line.slope) } : {}) };
}

/** Resistance a receiver adds to a loop. A load with no sense resistor is its own input impedance. */
const inLoop = (r: AnalogReceiverEnd) => r.senseOhm ?? r.impedanceOhm;

export interface Loading {
  /** Part of the value lost, when everything is stated. */
  fraction?: number;
  /** Combined receiver impedance for a voltage; loop resistance, cable included, for a current. */
  loadOhm?: number;
  basis?: Basis;
  missing: string[];
}

/** Voltage receivers are in parallel, current receivers in series. */
export function loading(c: AnalogChannel): Loading {
  const missing: string[] = [];
  const need = <T extends { value: number; basis: Basis }>(x: T | undefined, what: string) => { if (!x || !(x.value >= 0)) missing.push(what); return x && x.value >= 0 ? x : undefined; };
  const out = need(c.source.impedanceOhm, `output impedance of ${c.source.device}`);
  const cable = need(c.cable?.resistanceOhm, 'cable resistance');
  const ends = c.receivers.map((r) => (c.quantity === 'voltage' ? need(r.impedanceOhm, `input impedance of ${r.device}`) : need(inLoop(r), `sense resistor of ${r.device}`)));
  if (!ends.length) missing.push('a receiver');
  const known = ends.filter((x) => !!x);
  if (c.quantity === 'current') {
    if (!cable || known.length < ends.length || !ends.length) return { missing };
    const loadOhm = cable.value + known.reduce((n, x) => n + x.value, 0);
    const basis = weakest([cable.basis, ...known.map((x) => x.basis)]);
    // The loop resistance alone is enough for the compliance check.
    if (!out) return { loadOhm, basis, missing };
    return { loadOhm, fraction: loadOhm === 0 ? 0 : loadOhm / (out.value + loadOhm), basis: weakest([basis!, out.basis]), missing };
  }
  if (missing.length) return { missing };
  const loadOhm = 1 / known.reduce((n, x) => n + 1 / x.value, 0);
  const series = out!.value + cable!.value;
  return { loadOhm, fraction: series === 0 ? 0 : series / (series + loadOhm), basis: weakest([out!.basis, cable!.basis, ...known.map((x) => x.basis)]), missing };
}

/** Largest magnitude of the two scaling points: what loading and compliance are worked at. */
export const largest = (c: AnalogChannel) => (c.scaling ? Math.max(Math.abs(c.scaling.elecLow), Math.abs(c.scaling.elecHigh)) : undefined);

export interface Compliance {
  /** Volts the source has to drive. */
  neededV?: number;
  hasV?: number;
  ok?: boolean;
  missing: string[];
}

/** Whether a current output can drive its loop. Undefined for a voltage. */
export function compliance(c: AnalogChannel): Compliance | undefined {
  if (c.quantity !== 'current') return undefined;
  const { loadOhm, missing: loop } = loading(c);
  const max = largest(c);
  const hasV = c.source.complianceV?.value;
  const missing = [...loop.filter((x) => !x.startsWith('output impedance')), ...(max === undefined ? ['scaling'] : []), ...(hasV === undefined ? [`compliance voltage of ${c.source.device}`] : [])];
  const neededV = loadOhm === undefined || max === undefined ? undefined : (max / 1000) * loadOhm;
  return { neededV, hasV, missing, ...(neededV !== undefined && hasV !== undefined ? { ok: hasV >= neededV - 1e-9 } : {}) };
}

/** Attenuation in dB at a frequency, or why it is not known. */
export function attenuation(f: AnalogFilter | undefined, hz: number): number | string {
  if (!f) return 'the filter is not stated';
  if (f.response === 'none') return 0;
  if (f.response === 'other') return 'the response is not one the tool models';
  if (!f.order || !(f.order > 0)) return 'the filter order is not stated';
  if (!f.cutoffHz || !(f.cutoffHz.value > 0)) return 'the filter cutoff is not stated';
  return 10 * Math.log10(1 + (hz / f.cutoffHz.value) ** (2 * f.order));
}

export interface FilterPoint {
  key: 'band' | 'alias' | 'half' | 'image';
  label: string;
  hz?: number;
  db: number | string;
}

/** The attenuation figures reported for one end. For a source, only the first image. */
export function filterPoints(end: 'source' | 'receiver', e: AnalogSourceEnd | AnalogReceiverEnd, bandwidthHz: number | undefined): FilterPoint[] {
  const rate = end === 'source' ? (e as AnalogSourceEnd).updateRateHz : (e as AnalogReceiverEnd).sampleRateHz;
  const at = (key: FilterPoint['key'], label: string, hz: number | undefined, needs: string): FilterPoint => ({ key, label, hz, db: hz === undefined ? needs : hz < 0 ? 'the bandwidth is above the rate' : attenuation(e.filter, hz) });
  const band = bandwidthHz === undefined ? 'the signal has no bandwidth' : undefined;
  if (end === 'source') return [at('image', 'First image', rate && bandwidthHz !== undefined ? rate - bandwidthHz : undefined, band ?? 'the update rate is not stated')];
  const none = 'the sample rate is not stated';
  return [
    at('band', 'Loss at the signal bandwidth', bandwidthHz, band ?? ''),
    at('alias', 'Lowest frequency that aliases into the band', rate && bandwidthHz !== undefined ? rate - bandwidthHz : undefined, band ?? none),
    at('half', 'Half the sample rate', rate ? rate / 2 : undefined, none),
  ];
}

export type Condition = 'low' | 'high' | 'unpowered' | 'open' | 'short';

export interface Reading {
  key: Condition;
  condition: string;
  /** Value at the input. Absent when it is not known. */
  elec?: number;
  code?: number;
  eng?: number;
  /**
   *   ok          a good value taken as good, or a fault the receiver detects
   *   unsafe      a fault taken as a value, or a good value declared invalid
   *   unassessed  what happens has not been stated
   */
  state: 'ok' | 'unsafe' | 'unassessed';
  detected?: boolean;
  verdict: string;
  /** The field that would settle it, by end and key. */
  gap?: Gap;
}
export interface Gap { at: 'channel' | 'source' | 'receiver'; key: string }

/** What one receiver reads in five conditions, in the way of readDiscrete. */
export function readings(c: AnalogChannel, r: AnalogReceiverEnd, signal: Signal | undefined): Reading[] {
  const line = scalingLine(c);
  const codes = codesOf(r);
  const span = validSpan(c, signal);
  const thresholds = r.invalidBelow !== undefined || r.invalidAbove !== undefined;
  const direct = r.kind === 'direct';

  const read = (key: Condition, condition: string, elec: number): Reading => {
    const code = codes?.code(elec);
    // What the receiver acts on: a converter knows only its code.
    const seen = codes && code !== undefined ? codes.elec(code) : elec;
    const detected = codes && code !== undefined
      ? (r.invalidBelow !== undefined && code < codes.rawCode(r.invalidBelow)) || (r.invalidAbove !== undefined && code > codes.rawCode(r.invalidAbove))
      : (r.invalidBelow !== undefined && elec < r.invalidBelow) || (r.invalidAbove !== undefined && elec > r.invalidAbove);
    const conversion = codes && conversionOf(c, r);
    const eng = conversion && code !== undefined ? conversion.scale * code + conversion.offset : line?.toEng(elec);
    const base = { key, condition, elec, ...(code === undefined ? {} : { code }), ...(eng === undefined ? {} : { eng }), detected };
    if (key === 'low' || key === 'high') return detected ? { ...base, state: 'unsafe', verdict: 'No, a good value is declared invalid' } : { ...base, state: 'ok', verdict: 'Yes, read as a value' };
    if (detected) return { ...base, state: 'ok', verdict: 'Yes, declared invalid' };
    if (!direct && !codes) return { ...base, state: 'unassessed', verdict: `Not known: ${converterProblem(r)}`, ...(!r.converter ? { gap: { at: 'receiver', key: 'converter' } } : !r.range ? { gap: { at: 'receiver', key: 'range' } } : {}) };
    if (!span) return { ...base, state: 'unassessed', verdict: 'Not known: the valid span is not stated', ...(line ? {} : { gap: { at: 'channel', key: 'scaling' } }) };
    const slack = (span.high - span.low) * 1e-9 + (codes ? codes.lsb / 2 : 0);
    if (seen >= span.low - slack && seen <= span.high + slack) return { ...base, state: 'unsafe', verdict: 'No, reads as a valid value' };
    return thresholds ? { ...base, state: 'unsafe', verdict: 'No, out of range but taken as a value' } : { ...base, state: 'unassessed', verdict: 'Not known: outside the valid span, but no threshold is stated', gap: { at: 'receiver', key: 'invalidBelow' } };
  };
  const unknown = (key: Condition, condition: string, why: string, gap?: Gap): Reading => ({ key, condition, state: 'unassessed', verdict: `Not known: ${why}`, ...(gap ? { gap } : {}) });
  const limit = (key: 'low' | 'high', condition: string, eng: number | undefined): Reading =>
    (eng === undefined ? unknown(key, condition, 'the signal has no numeric range') : !line ? unknown(key, condition, 'the scaling is not stated', { at: 'channel', key: 'scaling' }) : read(key, condition, line.toElec(eng)));
  const open = (key: Condition, condition: string): Reading => {
    if (!r.openInput) return unknown(key, condition, 'what the input reads with the wire open is not stated', { at: 'receiver', key: 'openInput' });
    if (r.openInput === 'floating') return { key, condition, state: 'unsafe', detected: false, verdict: 'No, a floating input can read any value' };
    return r.range ? read(key, condition, r.openInput === 'low' ? r.range.low : r.range.high) : unknown(key, condition, 'the range of the input is not stated', { at: 'receiver', key: 'range' });
  };
  const { unpowered, device } = c.source;
  return [
    limit('low', `${device} at minimum`, signal?.min),
    limit('high', `${device} at maximum`, signal?.max),
    !unpowered ? unknown('unpowered', `${device} unpowered`, `what ${device} outputs unpowered is not stated`, { at: 'source', key: 'unpowered' }) : unpowered === 'open' ? open('unpowered', `${device} unpowered`) : read('unpowered', `${device} unpowered`, 0),
    open('open', 'Wire open'),
    // No voltage across the pair; or the current takes the short and none reaches the receiver.
    read('short', 'Wire shorted to return', 0),
  ];
}
