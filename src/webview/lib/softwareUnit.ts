import type { Signal, SignalBinding, SoftwareMapping } from '../model/types';
import { sameUnit } from './units';

/**
 * The unit of a flight software variable where it is stated and is not that of the ICD. Nothing where the variable holds
 * the ICD value as it is, so that whatever names the variable then reads as it did before variables had units.
 */
export function ownUnit(signal: Pick<Signal, 'type' | 'unit'>, m: Pick<SoftwareMapping, 'unit'> | undefined): string | undefined {
  const unit = m?.unit?.trim();
  if (!unit || (signal.type !== 'float' && signal.type !== 'uint')) return undefined;
  return sameUnit(unit, signal.unit?.trim() ?? '') ? undefined : unit;
}

/** Said where a name states a unit and its signal has none. A stated conversion says what the unit is for, and then nothing is wrong. */
export function noUnit(signal: Pick<Signal, 'type' | 'unit'>, m: Pick<SignalBinding, 'unit' | 'conversion'> | undefined): string | undefined {
  const unit = m?.unit?.trim();
  if (!unit || signal.unit?.trim() || m!.conversion) return undefined;
  if (signal.type === 'float' || signal.type === 'uint') return `The signal has no unit, so ${unit} cannot be converted. Clear the unit here, or give the signal its unit on Signals.`;
  return `The signal has no unit, because it is ${signal.type === 'bool' ? 'a yes/no value' : 'a list of states'}. Clear the unit ${unit} here.`;
}
