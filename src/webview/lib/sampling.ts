import type { Device, Project, SamplingMethod, Signal } from '../model/types';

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

/** The device's method; zero-order hold when none is chosen or the one chosen no longer exists. */
export function methodOf(p: Project, device: Device | undefined): SamplingMethod {
  const all = samplingMethods(p);
  return all.find((m) => m.id === device?.sampling?.method) ?? all.find((m) => m.id === DEFAULT_METHOD)!;
}

export interface Span {
  nominal: number;
  worst: number;
}

export interface ReceiverSampling {
  method: SamplingMethod;
  /** The LRU's own sample rate, when it is set. */
  rateHz?: number;
  /** Time between the samples the method works from: the slower of the frame and the LRU. */
  spacingMs: number;
  /** Quantization delay: the wait for the LRU's next sample after the data arrives. Zero when its rate is not set. */
  sampleMs: Span;
  /** Delay added by the method itself. */
  methodMs: Span;
}

/** Delay at one receiving LRU for data that arrives every `framePeriodMs`. */
export function receiverSampling(p: Project, device: Device | undefined, framePeriodMs: number): ReceiverSampling {
  const method = methodOf(p, device);
  const rateHz = device?.sampling?.rateHz && device.sampling.rateHz > 0 ? device.sampling.rateHz : undefined;
  const ownMs = rateHz ? 1000 / rateHz : 0;
  const spacingMs = Math.max(framePeriodMs, ownMs);
  return {
    method, rateHz, spacingMs,
    // The data lands at a random point in the LRU's cycle: half a cycle on average, a whole one at worst.
    sampleMs: { nominal: ownMs / 2, worst: ownMs },
    methodMs: { nominal: method.delay.nominal * spacingMs, worst: method.delay.worst * spacingMs },
  };
}

export interface ValueError extends Span {
  unit: string;
  /** As a percentage of the functional range. */
  nominalPct: number;
  worstPct: number;
}

/**
 * Error in the value from sampling, for a signal moving as fast as its
 * bandwidth allows: a sine of the full functional range at the bandwidth
 * frequency. With w = 2·pi·bandwidth·spacing and A = half the range, the error
 * is factor · w^order · A, capped at the range. Undefined without a bandwidth
 * and numeric range.
 */
export function valueError(method: SamplingMethod, signal: Signal, spacingMs: number): ValueError | undefined {
  if (signal.bandwidthHz === undefined || signal.min === undefined || signal.max === undefined || signal.max <= signal.min) return undefined;
  const range = signal.max - signal.min;
  const w = 2 * Math.PI * signal.bandwidthHz * (spacingMs / 1000);
  const of = (factor: number) => Math.min(range, factor * Math.pow(w, method.error.order) * (range / 2));
  const nominal = of(method.error.nominal);
  const worst = of(method.error.worst);
  return { nominal, worst, unit: signal.unit ?? '', nominalPct: (nominal / range) * 100, worstPct: (worst / range) * 100 };
}

export function setDeviceSampling(p: Project, deviceId: string, change: { method?: string; rateHz?: number | null }): Project {
  return {
    ...p,
    devices: p.devices.map((d) => {
      if (d.id !== deviceId) return d;
      const next = { method: d.sampling?.method ?? DEFAULT_METHOD, ...(d.sampling?.rateHz ? { rateHz: d.sampling.rateHz } : {}) };
      if (change.method !== undefined) next.method = change.method;
      if (change.rateHz === null) delete next.rateHz;
      else if (change.rateHz !== undefined && change.rateHz > 0) next.rateHz = change.rateHz;
      return { ...d, sampling: next };
    }),
  };
}

/** Why a new method cannot be added, or undefined when it can. */
export function methodProblem(p: Project, m: { label: string; delay: Span; error: { nominal: number; worst: number } }): string | undefined {
  if (!m.label.trim()) return 'Give the method a name.';
  if (samplingMethods(p).some((x) => x.id === methodId(m.label) || x.label.toLowerCase() === m.label.trim().toLowerCase())) return 'A method with that name already exists.';
  const numbers = [m.delay.nominal, m.delay.worst, m.error.nominal, m.error.worst];
  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) return 'Delay and error factors must be numbers, zero or more.';
  if (m.delay.nominal > m.delay.worst || m.error.nominal > m.error.worst) return 'A nominal figure cannot be larger than its worst case.';
  return undefined;
}

export const methodId = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export function addSamplingMethod(p: Project, m: Omit<SamplingMethod, 'id' | 'custom'>): Project {
  if (methodProblem(p, m)) return p;
  return { ...p, samplingMethods: [...(p.samplingMethods ?? []), { ...m, id: methodId(m.label), label: m.label.trim() }] };
}

/** Removes a project method. Devices that used it fall back to zero-order hold. */
export function removeSamplingMethod(p: Project, id: string): Project {
  return {
    ...p,
    samplingMethods: (p.samplingMethods ?? []).filter((m) => m.id !== id),
    devices: p.devices.map((d) => (d.sampling?.method === id ? { ...d, sampling: { ...d.sampling, method: DEFAULT_METHOD } } : d)),
  };
}
