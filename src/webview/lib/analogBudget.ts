import type { AnalogChannel, AnalogEnd, AnalogErrors, AnalogReceiverEnd, Basis, DriftTerm, ErrorTerm, Signal } from '../../core/model/types';
import { codesOf, converterProblem, largest, loading, scalingLine, termSize, unitOf, validSpan, type Codes } from './analog';
import { isLimit, NOISE_SIGMAS, PASS_TOTAL } from './analogPolicy';

/**
 * Static error from the value at the source to the value at one receiver. Each
 * term is taken at full scale of its own end, which is the largest it can be.
 * The error from sampling is a separate figure and is never added here.
 */

export type ErrorKey = 'offset' | 'gain' | 'linearity' | 'reference' | 'noise' | 'quantization' | 'offsetDrift' | 'gainDrift' | 'referenceDrift' | 'loading';

export const ERROR_LABELS: Record<ErrorKey, string> = {
  offset: 'Offset', gain: 'Gain', linearity: 'Linearity', reference: 'Reference', noise: `Noise, ${NOISE_SIGMAS} sigma`, quantization: 'Quantization',
  offsetDrift: 'Offset drift', gainDrift: 'Gain drift', referenceDrift: 'Reference drift', loading: 'Loading',
};

export interface BudgetTerm {
  end: 'source' | 'link' | 'receiver';
  device: string;
  key: ErrorKey;
  label: string;
  /** As stated: "0.1 %FS". */
  entered?: string;
  basis?: Basis | 'derived';
  ref?: string;
  /** Size in V or mA. Absent when it is not known. */
  elec?: number;
  /** Size in the signal's unit. Absent without scaling too. */
  eng?: number;
  /** Why there is no figure. */
  missing?: string;
}

export interface Total {
  elec: number;
  eng?: number;
}

export interface Budget {
  terms: BudgetTerm[];
  /** Totals of the terms that are known: all of them when `complete`. */
  worst: Total;
  rss: Total;
  complete: boolean;
  /** What has to be filled in, in plain words. */
  missing: string[];
  /** Stated figures that are not datasheet limits. */
  estimates: string[];
  limit?: number;
  /**
   *   pass          complete, from datasheet limits alone, and the pass total is within the accuracy
   *   estimate      the same, but a figure in it is not a datasheet limit
   *   over          the pass total is over and the other is not
   *   fails         even the RSS total is over
   *   incomplete    a term is missing, and the known part alone is within
   *   no-limit      the signal has no accuracy to hold it against
   */
  result: 'pass' | 'estimate' | 'over' | 'fails' | 'incomplete' | 'no-limit';
}

/** Largest distance from the temperature the figures are stated at. */
export const temperatureSpan = (e: Pick<AnalogErrors, 'tempC'> | undefined) => (e?.tempC ? Math.max(Math.abs(e.tempC.max - e.tempC.statedAt), Math.abs(e.tempC.min - e.tempC.statedAt)) : undefined);

const STATIC = ['offset', 'gain', 'linearity', 'reference', 'noise'] as const;
const DRIFT = ['offsetDrift', 'gainDrift', 'referenceDrift'] as const;

/**
 * Half an LSB, for a converter that rounds. The top code stands for one LSB less than the top of the range, so a value
 * there is off by a whole one. `high` is the highest value the signal reaches; without it the top is not ruled out.
 */
const quantization = (codes: Codes, high = Infinity) => Math.min(codes.lsb, Math.max(codes.lsb / 2, high - codes.elec(codes.max)));

function endTerms(end: 'source' | 'receiver', e: AnalogEnd, elec: string, high: number | undefined): BudgetTerm[] {
  const converter = e.kind === 'converter';
  const errors = e.errors ?? {};
  const dt = temperatureSpan(errors);
  const row = (key: ErrorKey, t: ErrorTerm | DriftTerm | undefined, factor: number | undefined): BudgetTerm[] => {
    const base = { end, device: e.device, key, label: ERROR_LABELS[key] };
    // An end with no converter has no reference to state.
    if (!t) return !converter && (key === 'reference' || key === 'referenceDrift') ? [] : [{ ...base, missing: 'Not stated' }];
    const entered = { entered: `${t.value} ${t.unit.replace('abs', elec)}`, basis: t.basis, ...(t.ref ? { ref: t.ref } : {}) };
    const size = termSize(e, t);
    if (typeof size === 'string') return [{ ...base, ...entered, missing: size }];
    return factor === undefined ? [{ ...base, ...entered, missing: 'the operating temperature is not stated' }] : [{ ...base, ...entered, elec: size * factor }];
  };
  const codes = codesOf(e);
  const rounding = codes && quantization(codes, high);
  return [
    ...STATIC.flatMap((k) => row(k, errors[k], k === 'noise' ? NOISE_SIGMAS : 1)),
    ...(converter ? [{ end, device: e.device, key: 'quantization' as const, label: ERROR_LABELS.quantization, entered: codes && rounding! > (codes.lsb / 2) * (1 + 1e-9) ? 'up to one LSB, at the top of the range' : 'half an LSB', basis: 'derived' as const, ...(rounding !== undefined ? { elec: rounding } : { missing: converterProblem(e) }) }] : []),
    ...DRIFT.flatMap((k) => row(k, errors[k], dt)),
  ];
}

export function errorBudget(c: AnalogChannel, r: AnalogReceiverEnd, signal: Signal | undefined): Budget {
  const line = scalingLine(c);
  const load = loading(c);
  const high = validSpan(c, signal)?.high;
  const at = largest(c);
  const loadingTerm: BudgetTerm = {
    end: 'link', device: 'Link', key: 'loading', label: ERROR_LABELS.loading,
    ...(load.fraction !== undefined ? { entered: `${Number((load.fraction * 100).toPrecision(3))} %`, basis: load.basis } : {}),
    ...(load.fraction !== undefined && at !== undefined ? { elec: load.fraction * at } : { missing: load.missing.length ? `${load.missing.join(', ')} not stated` : 'the scaling is not stated' }),
  };
  const terms = [
    ...endTerms('source', c.source, unitOf(c), high), loadingTerm,
    // A load with no converter is where the value is judged, so it adds nothing of its own.
    ...(r.kind === 'converter' ? endTerms('receiver', r, unitOf(c), high) : []),
  ].map((t) => (t.elec !== undefined && line ? { ...t, eng: t.elec / Math.abs(line.slope) } : t));

  const known = terms.flatMap((t) => (t.elec === undefined ? [] : [t.elec]));
  const total = (elec: number): Total => ({ elec, ...(line ? { eng: elec / Math.abs(line.slope) } : {}) });
  const worst = total(known.reduce((n, x) => n + x, 0));
  const rss = total(Math.sqrt(known.reduce((n, x) => n + x * x, 0)));
  const name = (t: BudgetTerm) => (t.end === 'link' ? t.label.toLowerCase() : `${t.label.toLowerCase()} of ${t.device}`);
  const missing = [
    ...terms.filter((t) => t.missing).map(name),
    ...[c.source, ...(r.kind === 'converter' ? [r] : [])].filter((e) => !e.errors?.tempC).map((e) => `operating temperature of ${e.device}`),
    ...(line ? [] : ['scaling']),
  ];
  const limit = signal?.accuracy;
  const complete = !missing.length;
  const over = (t: Total) => t.eng !== undefined && limit !== undefined && t.eng > limit * (1 + 1e-9);
  const estimates = terms.filter((t) => t.basis && t.basis !== 'derived' && !isLimit(t.basis)).map((t) => `${name(t)} (${t.basis})`);
  // Both totals only grow as terms are added, so a known part that is over stays over.
  const result: Budget['result'] = limit === undefined ? 'no-limit' : over(rss) ? 'fails' : over(PASS_TOTAL === 'worst' ? worst : rss) ? 'over' : !complete ? 'incomplete' : estimates.length ? 'estimate' : 'pass';
  return { terms, worst, rss, complete, missing, estimates, limit, result };
}
