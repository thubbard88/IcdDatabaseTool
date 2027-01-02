import { sameUnit } from '../../units';
import type { BaseType, DataType, Enumeration } from './basics';
import type { Fed } from './definition';
import { isBaseType, isEnumeration, isNumberType, sameType, typeName, written } from './values';

/** The rules on types, units and lengths that the elements and the ports of the block share. Each gives a sentence, or nothing. */

/** As long as an array can be, and as many ports as a gate can have. More could only be a mistake in the data, and would take for ever. */
export const MOST = 65_535;
export const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MOST;
const sizeOf = (s: DataType) => (s.length === undefined ? 'one value' : `a vector of ${s.length}`);

/** Checks on what an element or a port states itself. They give what goes after its name. */
export function typeWrong(type: DataType | undefined): string | undefined {
  if (!type) return 'has no type.';
  const { base, length, unit } = type;
  // logicOf hands on the name of a type that is not for a logic block. One that is gone has none.
  const name = typeof base === 'string' ? base : (base as Partial<Enumeration> | undefined)?.name;
  if (!isBaseType(base)) return name ? `has the type ${name}, which a logic block does not know.` : 'has a type that is gone.';
  if (length !== undefined && !isCount(length)) return `needs a length that is a whole number from 1 to ${MOST}.`;
  return unit === undefined || typeof unit === 'string' ? undefined : 'has a unit that is not a text.';
}
/** A value that is written, for its type. */
export const cannotHold = (base: BaseType): string => (isEnumeration(base) ? `has a value that ${base.name} does not have.` : `has a value that ${base} cannot hold.`);
/** One value for all places, or one for each. The type has to be right. */
export function valuesWrong(type: DataType, value: readonly string[]): string | undefined {
  if (!Array.isArray(value) || !value.length) return 'has no value.';
  if (!value.every((v) => written(type.base, v) !== undefined)) return cannotHold(type.base);
  return value.length === 1 || value.length === type.length ? undefined : `has ${value.length} values, and is ${sizeOf(type)}. Give one value, or one for each place.`;
}

/** Only what it carries, without what else is there. */
export const stated = ({ base, length, unit }: DataType): DataType => ({ base, ...(length === undefined ? {} : { length }), ...(unit === undefined ? {} : { unit }) });

export const notBoolean = (it: string, fed: readonly Fed[]): string | undefined => {
  const f = fed.find((x) => x.base !== 'boolean');
  return f && `${it}: ${f.name} is ${typeName(f.base)}. It has to be boolean. Use a comparison first.`;
};
export const notNumber = (it: string, fed: readonly Fed[]): string | undefined => {
  const f = fed.find((x) => !isNumberType(x.base));
  return f && `${it}: ${f.name} is ${typeName(f.base)}. It has to be a number.`;
};

/** Vectors have the same length. One value goes with any vector. */
export function lengthProblem(it: string, fed: readonly Fed[]): string | undefined {
  const first = fed.find((f) => f.length !== undefined);
  const other = first && fed.find((f) => f.length !== undefined && f.length !== first.length);
  return other && `${it}: ${first.name} is ${sizeOf(first)} and ${other.name} is ${sizeOf(other)}. Vectors need the same length.`;
}

/** The same type and the same unit. Nothing is converted, because nobody would see it in the diagram. */
export function pairProblem(it: string, [a, b]: readonly Fed[]): string | undefined {
  if (!sameType(a.base, b.base)) return `${it}: ${a.name} is ${typeName(a.base)} and ${b.name} is ${typeName(b.base)}. Both need the same type.`;
  return isNumberType(a.base) ? unitProblem(it, a, b) : undefined;
}

function unitProblem(it: string, a: Fed, b: Fed): string | undefined {
  const [x, y] = [a, b].map((s) => s.unit?.trim() ?? '');
  const says = (f: Fed, unit: string) => `${f.name} ${unit ? `is in ${unit}` : 'has no unit'}`;
  return sameUnit(x, y) ? undefined : `${it}: ${says(a, x)} and ${says(b, y)}. Both need the same unit.`;
}

/** A unit delay and a port of the block state what they carry. What arrives has to be just that. */
export function carries(it: string, s: DataType, f: Fed): string | undefined {
  if (!sameType(f.base, s.base)) return `${it} is ${typeName(s.base)}, and ${f.name} is ${typeName(f.base)}. Both need the same type.`;
  if (f.length !== s.length) return `${it} is ${sizeOf(s)}, and ${f.name} is ${sizeOf(f)}. Both need the same length.`;
  return isNumberType(s.base) ? unitProblem(it, { ...s, name: 'it' }, f) : undefined;
}

/** A result of this type, as long as the vectors that go in. Only a number has a unit. */
export function sized(fed: readonly Fed[], { base, unit }: DataType): DataType {
  return stated({ base, length: fed.find((f) => f.length !== undefined)?.length, unit: isNumberType(base) ? unit : undefined });
}

/** For an element that takes booleans and gives booleans, value by value. */
export const booleans = (fed: readonly Fed[], it: string): DataType | string => notBoolean(it, fed) ?? lengthProblem(it, fed) ?? sized(fed, { base: 'boolean' });
