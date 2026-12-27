import type { Signal, SignalBinding } from '../../../../core/model/types';
import { conversion, fits, inverse } from '../../units';
import type { Code, Level, Line, Variable } from './types';

/** Steps 5 and 6: whether a binding can be right, and the numbers that take its variable to the ICD value. */

/**
 * A bound of the range is converted in floating point, so one that is exactly the limit of a type can come out a few
 * parts in 10^16 beyond it: 65535 as 65535.000000000007. Each bound is taken this part of itself, or this much where it
 * is below 1, nearer to the inside of the range. That is far above any rounding, and far below a step of the types that
 * hold ranges.
 */
export const RANGE_ROUNDING = 1e-9;
const slack = (x: number) => RANGE_ROUNDING * Math.max(1, Math.abs(x));

/** What a target says of one value: a signal binding, or the variable of the design. */
export type Bound = Pick<SignalBinding, 'path' | 'type' | 'unit' | 'conversion'>;
/** `binding` is a binding of the integration data, `flight` and `simulation` what the design holds. */
export type Kind = 'binding' | 'flight' | 'simulation';

/**
 * Of a unit that a name states for a signal that has none, for the inspector, Check connections and the command line. It
 * follows "FCC-A, [Mach] in Flight software".
 */
export const noUnitText = (unit: string, mend = 'Take the unit out.'): string => `states the unit ${unit}, and the signal has no unit. ${mend}`;
/** The first of the problems that keeps a unit from being converted. A place that takes a unit refuses it. */
export const wrongUnit = (problems: Problem[]): Problem | undefined =>
  problems.find((x) => x.level === 'error' && ['unit-unknown', 'unit-incompatible', 'signal-without-unit'].includes(x.code));

export interface Problem { code: Code; level: Level; text: string }

export interface Converted {
  basis: Variable['basis'];
  unit?: string;
  toIcd?: Line;
  fromIcd?: Line;
  problems: Problem[];
}

const INTEGER_TYPES = /^u?int(8|16|32|64)$/;

/** The ends of the range of a signal in ICD units, as far as the ICD gives them, and whether that is all of it. */
function rangeOf(s: Signal): { ends: number[]; whole: boolean } {
  if (s.type === 'bool') return { ends: [0, 1], whole: true };
  if (s.type === 'enum') { const ends = (s.enumValues ?? []).map((v) => v.value); return { ends, whole: ends.length > 0 }; }
  const ends = [s.min, s.max].filter((x): x is number => x !== undefined && Number.isFinite(x));
  return { ends, whole: ends.length === 2 };
}

export function convert(s: Signal, b: Bound, kind: Kind): Converted {
  const problems: Problem[] = [];
  const add = (code: Code, level: Level, text: string) => problems.push({ code, level, text });
  const type = b.type?.trim();
  // The design has no place for a stated conversion.
  const mend = kind === 'flight' ? 'Correct the unit.' : 'Correct the unit, or state a conversion.';
  const made: Converted = { basis: 'none', problems, toIcd: { scale: 1, offset: 0 } };

  if (!b.path.trim()) add('path-empty', 'error', 'has a binding without a name. Enter what the endpoint calls it.');
  if (s.type === 'float' || s.type === 'uint') {
    const flight = kind === 'flight' ? b.unit?.trim() : undefined;
    if (kind !== 'binding' && (!flight || flight === s.unit?.trim())) {
      // A variable of the design that states no unit is in the ICD unit. A simulation signal has none to state.
      Object.assign(made, { basis: 'units', unit: s.unit });
    } else if (b.conversion) {
      Object.assign(made, { basis: 'stated', unit: b.unit, toIcd: { scale: b.conversion.scale, offset: b.conversion.offset } });
    } else if (!b.unit?.trim()) {
      made.basis = 'assumed';
      if (s.unit) add('unit-not-stated', 'not-checked', `states no unit, so ${s.unit} is assumed. State the unit of the variable.`);
    } else {
      const c = conversion(b.unit, s.unit);
      Object.assign(made, { basis: 'units', unit: b.unit, toIcd: 'problem' in c ? undefined : c });
      if (!s.unit?.trim()) add('signal-without-unit', 'error', noUnitText(b.unit.trim(), kind === 'flight' ? undefined : 'Take the unit out, or state a conversion.'));
      else if ('problem' in c && c.problem === 'unit-unknown') {
        const which = c.sides.map((x) => (x === 'from' ? `the unit ${b.unit} of the variable` : `the unit ${s.unit} of the ICD`)).join(' and ');
        add('unit-unknown', 'error', `cannot be converted: the workbench does not know ${which}. ${mend}`);
      } else if ('problem' in c) add('unit-incompatible', 'error', `is in ${b.unit} and the ICD value in ${s.unit}, which measure different things. ${mend}`);
    }
  } else if (b.unit?.trim()) add('signal-without-unit', 'warning', noUnitText(b.unit.trim()));
  const back = made.toIcd && inverse(made.toIcd);
  if (made.toIcd && !back) {
    add('unit-incompatible', 'error', 'has a stated conversion with a scale of 0, which gives every variable the same value. State another scale.');
    delete made.toIcd;
  }
  made.fromIcd = back;

  // The old simulation name has no type to check.
  if (kind === 'simulation') return made;
  if (!type) { add('type-not-checked', 'not-checked', 'has no type, so it is not known whether the variable can hold it. State the type.'); return made; }
  if ((s.type === 'bool' || s.type === 'enum') && (type === 'float32' || type === 'float64')) {
    add('type-mismatch', 'error', `is ${s.type === 'bool' ? 'a boolean' : 'an enumeration'} and the variable is a ${type}. Use a boolean or an integer type.`);
    return made;
  }
  if (fits(type, 0, 0) === 'type-not-checked') { add('type-not-checked', 'not-checked', `is in a variable of the type ${type}, which the workbench does not check. See that it can hold the range.`); return made; }
  if (!back) return made;
  const { ends, whole } = rangeOf(s);
  const held = ends.map((x) => x * back.scale + back.offset);
  const [low, high] = [Math.min(...held), Math.max(...held)];
  if (held.length && fits(type, low + slack(low), high - slack(high)) === 'range-too-small') {
    add('range-too-small', 'error', `ranges from ${low} to ${high} as a variable, which ${type} cannot hold. Use a larger type, or another unit.`);
  } else if (!whole && INTEGER_TYPES.test(type)) {
    add('type-not-checked', 'not-checked', `has no full numeric range in the ICD, so it is not known whether ${type} holds it. Give the signal a minimum and a maximum.`);
  }
  return made;
}
