import type { AnalogChannel, AnalogEnd, Bus, BusType, Device, Frame, SamplingMethod, Signal } from '../../core/model/types';

/**
 * Numbers that no delay may be worked out from: a negative jitter, a worst case below its nominal. The forms refuse
 * them, but a data file can hold one. It is never replaced by a number that would do. Whatever rests on it has no
 * figure, and says why in the words from here, which Checks uses too.
 */
export interface InputFault {
  /** The field as stored: "jitterMs", "delay.worst". */
  field: string;
  /** Starts small, with no full stop: "the jitter of 0x18F is −10 ms, and must be zero or more". */
  text: string;
}

const RULES = {
  'above zero': (n: number) => n > 0,
  'zero or more': (n: number) => n >= 0,
  'eight or more': (n: number) => n >= 8,
  'a whole number, zero or more': (n: number) => Number.isInteger(n) && n >= 0,
  'a whole number above zero': (n: number) => Number.isInteger(n) && n > 0,
  '1 or 2': (n: number) => n === 1 || n === 2,
};
type Rule = keyof typeof RULES;

const shown = (n: number, unit = '') => (Number.isNaN(n) ? 'not a number' : `${String(n).replace('-', '−')}${unit && ` ${unit}`}`);

/** A value that is left out is missing, which is reported elsewhere and is no fault. */
function check(field: string, what: string, value: number | undefined, rule: Rule, unit?: string): InputFault[] {
  return value === undefined || (Number.isFinite(value) && RULES[rule](value)) ? [] : [{ field, text: `the ${what} is ${shown(value, unit)}, and must be ${rule}` }];
}

/** Two figures of one thing, each zero or more, the worst no smaller than the nominal. */
function span(field: string, what: string, s: { nominal?: number; worst: number } | undefined, unit?: string): InputFault[] {
  if (!s) return [];
  const each = [...check(`${field}.nominal`, `nominal ${what}`, s.nominal, 'zero or more', unit), ...check(`${field}.worst`, `worst ${what}`, s.worst, 'zero or more', unit)];
  if (each.length || s.nominal === undefined || s.nominal <= s.worst) return each;
  return [{ field: `${field}.worst`, text: `the worst ${what}, ${shown(s.worst, unit)}, is below the nominal one, ${shown(s.nominal, unit)}: raise the worst or lower the nominal` }];
}

export const isPositive = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0;

/** "Invalid input: the jitter of 0x18F is −10 ms, and must be zero or more" */
export const invalidInput = (x: InputFault) => `Invalid input: ${x.text}`;
/** The same as a sentence of its own. */
export const faultSentence = (x: InputFault) => `${x.text[0].toUpperCase()}${x.text.slice(1)}.`;

export const frameFaults = (f: Frame, name = f.id): InputFault[] => [
  ...check('rateHz', `rate of ${name}`, f.rateHz, 'above zero', 'Hz'),
  ...check('jitterMs', `jitter of ${name}`, f.jitterMs, 'zero or more', 'ms'),
  ...check('payloadBytes', `payload size of ${name}`, f.payloadBytes, 'a whole number, zero or more', 'bytes'),
  ...check('priority', `priority of ${name}`, f.priority, 'a whole number, zero or more'),
];

type Factors = Pick<SamplingMethod, 'label' | 'delay'> & { error: { nominal: number; worst: number; order?: number } };
export const delayFaults = (m: Factors) => span('delay', `delay factor of the sampling method ${m.label}`, m.delay);
export const errorFaults = (m: Factors): InputFault[] => [
  ...span('error', `error factor of the sampling method ${m.label}`, m.error),
  ...check('error.order', `error order of the sampling method ${m.label}`, m.error.order, '1 or 2'),
];

export const samplingFaults = (d: Device | undefined) => check('sampling.rateHz', `sample rate of ${d?.id}`, d?.sampling?.rateHz, 'above zero', 'Hz');
/** The specified delay and the end-to-end limit. No frame can be sent often enough for a delay of zero, so that is refused as well. */
export const limitFaults = (s: Signal) => [
  ...check('latencyMs', `specified delay of ${s.name}`, s.latencyMs, 'above zero', 'ms'),
  ...check('endToEndMs', `end-to-end limit of ${s.name}`, s.endToEndMs, 'above zero', 'ms'),
];
export const bandwidthFaults = (s: Signal) => check('bandwidthHz', `bandwidth of ${s.name}`, s.bandwidthHz, 'zero or more', 'Hz');
export const maxRateFaults = (s: Signal) => check('maxRate', `fastest change of ${s.name}`, s.maxRate, 'above zero');
export const bitRateFaults = (b: Pick<Bus, 'name' | 'bitRate'>) => check('bitRate', `bit rate of ${b.name}`, b.bitRate, 'above zero', 'bit/s');
export const loadLimitFaults = (b: Pick<Bus, 'name' | 'loadLimitPct'>) => check('loadLimitPct', `load limit of ${b.name}`, b.loadLimitPct, 'above zero', '%');
/** What the length of a frame rests on. */
export const framingFaults = (t: BusType): InputFault[] => [
  ...check('overheadBits', `overhead of a frame in the bus type ${t.name}`, t.overheadBits, 'zero or more', 'bits'),
  ...check('bitsPerByte', `number of bits for each payload byte in the bus type ${t.name}`, t.bitsPerByte, 'eight or more'),
];
export const payloadLimitFaults = (t: BusType) => check('maxPayloadBytes', `largest payload of the bus type ${t.name}`, t.maxPayloadBytes, 'a whole number above zero', 'bytes');

/** The delays, rates and counts that one end of an analog channel uses, by field: "convertMs", "filter.delayMs". */
export function analogEndFaults(e: AnalogEnd): InputFault[] {
  // Either end has only some of these. The others are then left out.
  const x = e as AnalogEnd & Partial<AnalogChannel['source']> & Partial<AnalogChannel['receivers'][number]>;
  const of = `of ${e.device}`;
  const f = x.filter?.response === 'none' ? undefined : x.filter;
  const filter = [
    ...check('filter.cutoffHz', `filter cutoff ${of}`, f?.cutoffHz?.value, 'above zero', 'Hz'),
    // The delay of a first-order filter comes from its cutoff.
    ...(f?.response === 'butterworth' && f.order === 1 ? [] : span('filter.delayMs', `filter delay ${of}`, f?.delayMs, 'ms')),
  ];
  if (e.kind === 'direct') return [...span('responseMs', `response time ${of}`, x.responseMs, 'ms'), ...filter];
  return [
    ...check('updateRateHz', `update rate ${of}`, x.updateRateHz, 'above zero', 'Hz'),
    ...check('sampleRateHz', `sample rate ${of}`, x.sampleRateHz, 'above zero', 'Hz'),
    ...check('channelsInScan', `number of channels sharing the converter ${of}`, x.channelsInScan, 'a whole number above zero'),
    ...span('transferMs', `transfer time ${of}`, x.transferMs, 'ms'),
    ...span('convertMs', `conversion time ${of}`, x.convertMs, 'ms'),
    ...span('settleMs', `settling time ${of}`, x.settleMs, 'ms'),
    ...span('muxMs', `multiplexer settling time ${of}`, x.muxMs, 'ms'),
    ...span('acquireMs', `acquisition time ${of}`, x.acquireMs, 'ms'),
    ...filter,
  ];
}

/** What an input of an interface states of the unit itself. */
export const inputLimitFaults = (i: { name: string; minRateHz?: number; timeoutMs?: number; resolution?: { signalId: string; value: number }[] }): InputFault[] => [
  ...check('minRateHz', `slowest rate of ${i.name}`, i.minRateHz, 'above zero', 'Hz'), ...check('timeoutMs', `time-out of ${i.name}`, i.timeoutMs, 'above zero', 'ms'),
  ...(i.resolution ?? []).flatMap((x) => check(`resolution/${x.signalId}`, `step of a signal at ${i.name}`, x.value, 'above zero')),
];
