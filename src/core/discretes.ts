import type { Discrete } from './model/types';

export type Wire = 'Ground' | 'Open';

export interface DiscreteReading {
  condition: string;
  wire: Wire;
  /** True when the receiver concludes the active (true) state. */
  reads: boolean;
  /** The label the receiver shows. */
  label: string;
  /** False when a fault reads as the active state. */
  safe: boolean;
  /** Whether the receiver can tell the fault, without colour. Empty for the normal state, which is no fault. */
  verdict: string;
}

const other = (w: Wire): Wire => (w === 'Ground' ? 'Open' : 'Ground');

/**
 * What the receiver reads under the five conditions, for a two-state discrete.
 * A fault is unsafe when it reads as the true/active state.
 */
export function readDiscrete(d: Pick<Discrete, 'activeState' | 'unpoweredSource' | 'trueLabel' | 'falseLabel'>, from: string): DiscreteReading[] {
  const label = (reads: boolean) => (reads ? d.trueLabel : d.falseLabel);
  const fault = (condition: string, wire: Wire, how: string): DiscreteReading => {
    const reads = wire === d.activeState;
    return {
      condition,
      wire,
      reads,
      label: label(reads),
      safe: !reads,
      verdict: reads ? `No, ${how}` : 'Yes',
    };
  };
  const failed = fault(`${from} failed`, other(d.activeState), 'reads as ' + d.trueLabel);
  const broken = fault('Wire broken', 'Open', 'needs another check');
  if (broken.safe && broken.wire === failed.wire) broken.verdict = 'Yes, same as a failure';
  return [
    { condition: `${from} ${d.trueLabel.toLowerCase()}`, wire: d.activeState, reads: true, label: d.trueLabel, safe: true, verdict: '' },
    failed,
    fault(`${from} unpowered`, d.unpoweredSource, 'needs another check'),
    broken,
    fault('Wire shorted to ground', 'Ground', 'needs another check'),
  ];
}
