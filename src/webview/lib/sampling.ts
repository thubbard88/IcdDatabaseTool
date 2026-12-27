import type { Device, Project, SamplingMethod, Signal } from '../../core/model/types';
import { delayFaults, errorFaults, faultSentence, invalidInput, isPositive, samplingFaults } from './inputFaults';

/**
 * How an LRU samples the signals it receives, and what that costs in delay
 * and in value error.
 *
 * A method is data: two delay factors and an error law. The standard ones are
 * listed here; a project adds its own in `samplingMethods`, and they are used
 * exactly like the standard ones. Nothing else in the tool names a method.
 */

export const STANDARD_METHODS: SamplingMethod[] = [
  {
    id: 'zoh', label: 'Zero-order hold (ZOH)',
    summary: 'Uses the latest value received and holds it until the next. Adds no delay of its own; the value is stale by up to one sample.',
    delay: { nominal: 0, worst: 0 }, error: { order: 1, nominal: 0.5, worst: 1 },
  },
  {
    id: 'foh', label: 'First-order hold (FOH)',
    summary: 'Ramps between the last two samples, so the output runs one sample behind. Smooth, with a small error.',
    delay: { nominal: 1, worst: 1 }, error: { order: 2, nominal: 1 / 12, worst: 1 / 8 },
  },
  {
    id: 'interp', label: 'Linear interpolation (interp)',
    summary: 'Interpolates between the two samples either side of the time wanted, which means waiting for the later one: one sample of delay.',
    delay: { nominal: 1, worst: 1 }, error: { order: 2, nominal: 1 / 12, worst: 1 / 8 },
  },
  {
    id: 'predictive-foh', label: 'Predictive first-order hold',
    summary: 'Extends the slope of the last two samples forward. Adds no delay, at the cost of a larger error when the signal curves.',
    delay: { nominal: 0, worst: 0 }, error: { order: 2, nominal: 5 / 12, worst: 1 },
  },
  {
    id: 'nearest', label: 'Nearest sample',
    summary: 'Takes whichever sample is closest in time, which means waiting up to half a sample for the next one.',
    delay: { nominal: 0.25, worst: 0.5 }, error: { order: 1, nominal: 0.25, worst: 0.5 },
  },
];

export const DEFAULT_METHOD = 'zoh';

/** Standard methods, then the project's own. A project method cannot replace a standard one. */
export function samplingMethods(p: Project): SamplingMethod[] {
  const own = (p.samplingMethods ?? []).filter((m) => !STANDARD_METHODS.some((s) => s.id === m.id));
  return [...STANDARD_METHODS, ...own.map((m) => ({ ...m, custom: true }))];
}

export const isStandardMethod = (id: string) => STANDARD_METHODS.some((m) => m.id === id);

/** How the method came about: chosen on the LRU, taken because none is chosen, or chosen but no longer in the project. */
export type MethodSource = 'chosen' | 'default' | 'missing';

export interface MethodChoice {
  /** Absent when the one chosen no longer exists: nothing is put in its place. */
  method?: SamplingMethod;
  source: MethodSource;
  /** The ID stored on the device; '' when none is. */
  id: string;
}

export function methodChoice(p: Project, device: Device | undefined): MethodChoice {
  const id = device?.sampling?.method ?? '';
  const all = samplingMethods(p);
  if (!id) return { method: all.find((m) => m.id === DEFAULT_METHOD), source: 'default', id };
  const method = all.find((m) => m.id === id);
  return { method, source: method ? 'chosen' : 'missing', id };
}

/** The device's method: the default when none is chosen, undefined when the one chosen no longer exists. */
export const methodOf = (p: Project, device: Device | undefined): SamplingMethod | undefined => methodChoice(p, device).method;

export function methodLabel(c: MethodChoice): string {
  if (c.source === 'missing') return `Unknown method "${c.id}"`;
  return c.source === 'default' ? `${c.method!.label}, the default` : c.method!.label;
}

export interface Span {
  nominal: number;
  worst: number;
}

export interface ReceiverSampling {
  choice: MethodChoice;
  /** The LRU's own sample rate, when it is set. */
  rateHz?: number;
  /** Time between frames. */
  framePeriodMs: number;
  /** Time between two values the method works from: see `spacing`. The frame alone while the LRU has no rate. */
  spacingMs: Span;
  /** The wait for the LRU's next sample after the data arrives. Absent when its rate is not set: unknown, not zero. */
  sampleMs?: Span;
  /** Delay added by the method itself. Absent when the method is unknown, or its delay factors cannot be used. */
  methodMs?: Span;
  /** There is a sample rate, but not one that can be used. */
  rateInvalid?: true;
  /** The method delay rests on the frame period alone, and a rate can only make it longer. */
  methodAtLeast: boolean;
  /** What has to be filled in before the delay is complete, in plain words. */
  missing: string[];
}

/**
 * Time between two values that get through a chain of samplers, each on its own
 * clock: the longest period on average, and up to the sum of them, because a
 * value can just miss each of them. A held value gets as old as that sum.
 */
export const spacing = (periodsMs: number[]): Span => ({ nominal: Math.max(...periodsMs), worst: periodsMs.reduce((sum, x) => sum + x, 0) });

/** Delay at one receiving LRU for data that arrives every `framePeriodMs`. */
export function receiverSampling(p: Project, device: Device | undefined, framePeriodMs: number): ReceiverSampling {
  const choice = methodChoice(p, device);
  const { method } = choice;
  const rateHz = isPositive(device?.sampling?.rateHz) ? device.sampling.rateHz : undefined;
  const [badRate] = samplingFaults(device);
  const [badDelay] = method ? delayFaults(method) : [];
  const usable = badDelay ? undefined : method;
  const ownMs = rateHz ? 1000 / rateHz : undefined;
  const spacingMs = spacing([framePeriodMs, ...(ownMs === undefined ? [] : [ownMs])]);
  const who = device?.id ?? 'The receiver';
  const missing: string[] = [];
  if (badRate) missing.push(invalidInput(badRate));
  else if (!rateHz) missing.push(`${who} sampling rate is not configured`);
  if (!method) missing.push(`${who} uses sampling method "${choice.id}", which no longer exists`);
  if (badDelay) missing.push(`${invalidInput(badDelay)}. ${who} uses it`);
  return {
    choice, rateHz, ...(badRate ? { rateInvalid: true as const } : {}), framePeriodMs, spacingMs, missing,
    // The data lands at a random point in the LRU's cycle: half a cycle on average, a whole one at worst.
    sampleMs: ownMs === undefined ? undefined : { nominal: ownMs / 2, worst: ownMs },
    methodMs: usable && { nominal: usable.delay.nominal * spacingMs.nominal, worst: usable.delay.worst * spacingMs.worst },
    methodAtLeast: !rateHz && !!usable && usable.delay.worst > 0,
  };
}

/** A unit in one second: "kt/s". A unit that is a rate already reads "deg/s per second". */
export const perSecond = (unit: string | undefined): string => (!unit?.trim() ? 'per second' : unit.includes('/') ? `${unit.trim()} per second` : `${unit.trim()}/s`);

/** Largest error in the value, and the average of it while the signal changes at its fastest. */
export interface ValueError extends Span {
  unit: string;
  /** As a percentage of the functional range. Absent when the signal has none. */
  nominalPct?: number;
  worstPct?: number;
  /** The figure was cut off at the full range. */
  nominalCapped: boolean;
  worstCapped: boolean;
}

/** Why no error can be given, and which field of the signal would mend it. */
export interface ErrorGap {
  text: string;
  needs?: 'maxRate' | 'bandwidthHz';
}

/** Undefined when an error can be given. */
export function errorGap(method: SamplingMethod | undefined, signal: Signal): ErrorGap | undefined {
  if (!method) return { text: 'The sampling method no longer exists.' };
  if (signal.type !== 'float' && signal.type !== 'uint') return { text: `Does not apply, because ${signal.name} is not a quantity.` };
  const [bad] = errorFaults(method);
  if (bad) return { text: `${invalidInput(bad)}.` };
  if (!(signal.maxRate! > 0) || !Number.isFinite(signal.maxRate)) return { text: `Set how fast ${signal.name} can change to see this`, needs: 'maxRate' };
  if (method.error.order === 2 && (!(signal.bandwidthHz! >= 0) || !Number.isFinite(signal.bandwidthHz))) return { text: `Set the bandwidth of ${signal.name} to see this`, needs: 'bandwidthHz' };
  return undefined;
}

/** Highest minus lowest value. Undefined when they are not both given, or not in order. */
export const spanOf = (s: Signal): number | undefined => (s.max! > s.min! ? s.max! - s.min! : undefined);

/**
 * How sharply the signal can bend: the most its rate of change can change in a
 * second. Holds for any signal with nothing above its bandwidth f, by
 * Bernstein's inequality: 2·pi·f times its fastest change, and no more than
 * (2·pi·f)² times half its range.
 */
export function sharpestBend(s: Signal): { value: number; by: 'rate' | 'range' } {
  const w = 2 * Math.PI * s.bandwidthHz!;
  const range = spanOf(s);
  const [byRate, byRange] = [w * s.maxRate!, range === undefined ? Infinity : (w * w * range) / 2];
  return byRange < byRate ? { value: byRange, by: 'range' } : { value: byRate, by: 'rate' };
}

/**
 * Error in the value from sampling, for a signal that changes by at most
 * `maxRate` a second. With D the longest time between samples: factor · maxRate · D
 * for a method that holds a value, factor · bend · D² for one that draws a line
 * between values. Capped at the range, where there is one. The cap is a
 * convention: it does not show that an extrapolating method cannot overshoot.
 * Undefined when errorGap names a reason. No fastest change is ever assumed.
 */
export function valueError(method: SamplingMethod | undefined, signal: Signal, spacingMs: number): ValueError | undefined {
  if (!method || errorGap(method, signal)) return undefined;
  const range = spanOf(signal);
  const d = spacingMs / 1000;
  const unitError = method.error.order === 1 ? signal.maxRate! * d : sharpestBend(signal).value * d * d;
  const at = (factor: number) => Math.min(range ?? Infinity, factor * unitError);
  const pct = (x: number) => (range === undefined ? undefined : (x / range) * 100);
  const [nominal, worst] = [at(method.error.nominal), at(method.error.worst)];
  return {
    nominal, worst, unit: signal.unit ?? '', nominalPct: pct(nominal), worstPct: pct(worst),
    nominalCapped: nominal < method.error.nominal * unitError, worstCapped: worst < method.error.worst * unitError,
  };
}

/** Sets an LRU's sampling. A method of '' means none is chosen, so the default applies and is labelled as such. */
export function setDeviceSampling(p: Project, deviceId: string, change: { method?: string; rateHz?: number | null }): Project {
  return {
    ...p,
    devices: p.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next: NonNullable<Device['sampling']> = { method: d.sampling?.method ?? '', ...(d.sampling?.rateHz ? { rateHz: d.sampling.rateHz } : {}) };
      if (change.method !== undefined) next.method = change.method;
      if (change.rateHz === null) delete next.rateHz;
      else if (change.rateHz !== undefined && change.rateHz > 0) next.rateHz = change.rateHz;
      if (next.method || next.rateHz) return { ...d, sampling: next };
      const { sampling: _none, ...rest } = d;
      return rest;
    }),
  };
}

/** Why a method cannot be added, or put in the place of the one with the ID `was`. Undefined when it can. */
export function methodProblem(p: Project, m: { label: string; delay: Span; error: { nominal: number; worst: number; order?: number } }, was?: string): string | undefined {
  if (!m.label.trim()) return 'Give the method a name.';
  if (samplingMethods(p).some((x) => x.id !== was && (x.id === methodId(m.label) || x.label.toLowerCase() === m.label.trim().toLowerCase()))) return 'A method with that name already exists.';
  const [bad] = [...delayFaults(m), ...errorFaults(m)];
  return bad && faultSentence(bad);
}

export const methodId = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export function addSamplingMethod(p: Project, m: Omit<SamplingMethod, 'id' | 'custom'>): Project {
  if (methodProblem(p, m)) return p;
  return { ...p, samplingMethods: [...(p.samplingMethods ?? []), { ...m, id: methodId(m.label), label: m.label.trim() }] };
}

/** Changes a project method. It keeps its ID, so the devices that use it go on doing so. */
export function updateSamplingMethod(p: Project, id: string, m: Omit<SamplingMethod, 'id' | 'custom'>): Project {
  if (methodProblem(p, m, id)) return p;
  return { ...p, samplingMethods: (p.samplingMethods ?? []).map((x) => (x.id === id ? { ...x, ...m, id, label: m.label.trim() } : x)) };
}

/** Removes a project method. Devices that used it fall back to zero-order hold. */
export function removeSamplingMethod(p: Project, id: string): Project {
  return {
    ...p,
    samplingMethods: (p.samplingMethods ?? []).filter((m) => m.id !== id),
    devices: p.devices.map((d) => (d.sampling?.method === id ? { ...d, sampling: { ...d.sampling, method: DEFAULT_METHOD } } : d)),
  };
}
