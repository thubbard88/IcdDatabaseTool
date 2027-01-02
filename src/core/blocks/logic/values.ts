import type { BaseType, Comparison, DataType, Enumeration, IntegerType, NumberType, Scalar, ValueType } from './basics';

/** What a type holds, and arithmetic on single values. What each element computes is in elements/. */

const INTEGERS: Record<IntegerType, { bits: number; signed: boolean }> = {
  int8: { bits: 8, signed: true }, int16: { bits: 16, signed: true }, int32: { bits: 32, signed: true }, int64: { bits: 64, signed: true },
  uint8: { bits: 8, signed: false }, uint16: { bits: 16, signed: false }, uint32: { bits: 32, signed: false }, uint64: { bits: 64, signed: false },
};

export const isInteger = (type: BaseType): type is IntegerType => typeof type === 'string' && Object.hasOwn(INTEGERS, type);
export const isFloat = (type: BaseType): type is 'float32' | 'float64' => type === 'float32' || type === 'float64';
export const isNumberType = (type: BaseType): type is NumberType => isFloat(type) || isInteger(type);
/** A type by its name, without the enumerations. */
export const isValueType = (type: string): type is ValueType => type === 'boolean' || isFloat(type as BaseType) || isInteger(type as BaseType);
export const isEnumeration = (type: BaseType): type is Enumeration => typeof type === 'object';
/** What is stored may be written by hand, so nothing is taken for granted. */
export const isBaseType = (type: unknown): type is BaseType => (typeof type === 'object' && type !== null
  ? isInteger((type as Enumeration).base) && Array.isArray((type as Enumeration).values) && (type as Enumeration).values.every((v) => typeof v === 'object' && v !== null)
  : type === 'boolean' || isNumberType(type as BaseType));
/** The type of the number that goes along the line. */
export const carried = (type: BaseType): ValueType => (isEnumeration(type) ? type.base : type);
export const sameType = (a: BaseType, b: BaseType): boolean => (isEnumeration(a) && isEnumeration(b) ? a.id === b.id : a === b);
/** For a sentence. */
export const typeName = (type: BaseType): string => (isEnumeration(type) ? `the enumeration ${type.name}` : type);

function range(type: IntegerType): [least: bigint, most: bigint] {
  const { bits, signed } = INTEGERS[type];
  const above = 1n << BigInt(signed ? bits - 1 : bits);
  return [signed ? -above : 0n, above - 1n];
}

/** Whether the type can hold exactly this value. An enumeration holds every number of its base, because hand code can put any into it. */
export function holds(type: BaseType, value: unknown): value is Scalar {
  const held = carried(type);
  if (held === 'boolean') return typeof value === 'boolean';
  if (!isInteger(held)) return typeof value === 'number' && (held === 'float64' || Number.isNaN(value) || Math.fround(value) === value);
  if (INTEGERS[held].bits === 64 ? typeof value !== 'bigint' : !Number.isInteger(value)) return false;
  const [least, most] = range(held);
  const whole = BigInt(value as number | bigint);
  return whole >= least && whole <= most;
}

/** The sign, the digits before and after the point, and the exponent. */
const DECIMAL = /^(-?)(?=\.?\d)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;

/** What a text is in a type, or a whole sentence that says why it is nothing. */
export type Held = { value: Scalar } | { why: string };

/**
 * A decimal number in the type: the one place that reads a number that a person typed, for charts and logic alike. Whole numbers
 * are exact in all 64 bits, also when they are written as 3e3. Nothing is ever cut: what the type cannot hold is refused.
 */
export function numberIn(type: NumberType, text: string): Held {
  const [, sign, before, after = '', exponent = '0'] = DECIMAL.exec(text) ?? [];
  const near = Number(text);
  if (before === undefined || !Number.isFinite(near)) return { why: `"${text}" is not a decimal number that can be used.` };
  const digits = (before + after).replace(/^0+/, '');
  if (!isInteger(type)) {
    const held = rounded(type, near);
    if (!Number.isFinite(held)) return { why: `${text} is too large for ${type}.` };
    return held === 0 && digits ? { why: `${text} is so small that it would be 0 in ${type}.` } : { value: held };
  }
  // The digits without the point, and how many zeros follow them. Below 0, so many digits have to be zeros and are taken away.
  const zeros = Number(exponent) - after.length;
  if (digits && zeros < 0 && !(digits.length > -zeros && /^0+$/.test(digits.slice(zeros)))) return { why: `${text} is not a whole number, but ${type} holds only whole numbers.` };
  const size = !digits ? 0n : zeros < 0 ? BigInt(digits.slice(0, zeros)) : BigInt(digits) * 10n ** BigInt(zeros);
  const whole = sign ? -size : size;
  // What wraps to another number does not fit. Typed numbers are refused then, and never wrapped.
  const held = wrapped(type, whole);
  return BigInt(held as number | bigint) === whole ? { value: held } : { why: `${text} does not fit into ${type}.` };
}

/**
 * A value that is written in an element, as the type holds it. It is stored as text: true, false, a decimal number, or
 * the ID of a value of an enumeration. A float32 takes the nearest value. Nothing where the type cannot hold it: no such
 * text, out of range, not whole, or so small that it would become 0.
 */
export function written(type: BaseType, text: unknown): Scalar | undefined {
  if (typeof text !== 'string') return undefined;
  if (isEnumeration(type)) return written(type.base, type.values.find((v) => v.id === text)?.number);
  if (type === 'boolean') return text === 'true' ? true : text === 'false' ? false : undefined;
  const held = numberIn(type, text);
  return 'value' in held ? held.value : undefined;
}

/** The value where none is written: false, 0, or the value of an enumeration with the number 0. Nothing when there is no such value. */
export function unwritten(type: BaseType): Scalar | undefined {
  if (type === 'boolean') return false;
  return isEnumeration(type) ? type.values.map((v) => written(type.base, v.number)).find((n) => Number(n) === 0) : written(type, '0');
}

/** One of the values that are written in an element: one for all places, or one for each. */
export const writtenAt = (type: BaseType, texts: readonly string[], place: number): Scalar => written(type, texts[texts.length === 1 ? 0 : place])!;

/** What is written, as a person reads it on the element. */
export function shown({ base }: Pick<DataType, 'base'>, texts: readonly string[]): string {
  const names = texts.map((t) => (isEnumeration(base) ? base.values.find((v) => v.id === t)?.name ?? t : t));
  return names.length === 1 ? names[0] : `[${names.join(', ')}]`;
}

/**
 * What a comparison gives when one of its values, or both, is a NaN. Decided on 2027-01-01, for the time being: as in C++,
 * != is true and every other comparison is false. Only here. Another answer also needs a change in the C++ of elements/compare.ts.
 */
export const compareNan = (op: Comparison): boolean => op === '!=';

const COMPARISONS: Record<Comparison, (a: Scalar, b: Scalar) => boolean> = {
  '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};
export const OPS = Object.keys(COMPARISONS) as readonly Comparison[];

/** The only place that compares two values, for charts and logic alike. Both have the same type, and an enumeration is its number. */
export const compared = (op: Comparison, a: Scalar, b: Scalar): boolean => (Number.isNaN(a) || Number.isNaN(b) ? compareNan(op) : COMPARISONS[op](a, b));

/** A result in floating point, as the type holds it. */
export const rounded = (type: BaseType, exact: number) => (type === 'float32' ? Math.fround(exact) : exact);

/** An exact whole result, as the type holds it. Decided on 2027-01-01, for now: it wraps around, modulo 2 to the number of bits. */
export function wrapped(type: IntegerType, exact: bigint): Scalar {
  const { bits, signed } = INTEGERS[type];
  const held = signed ? BigInt.asIntN(bits, exact) : BigInt.asUintN(bits, exact);
  return bits === 64 ? held : Number(held);
}

/** One operation in all its forms. For an operation on one value, b is the same value again. */
export interface Operation {
  float(a: number, b: number): number;
  /** The exact result. It is brought back into the type afterwards. */
  whole(a: bigint, b: bigint): bigint;
  /** The C++ expression for two values of this type. */
  cpp(a: string, b: string, type: BaseType): string;
}

/** One operation, rounded or wrapped at once. */
export function arithmetic(of: Operation, type: BaseType, a: Scalar, b: Scalar): Scalar {
  if (isInteger(type)) return wrapped(type, of.whole(BigInt(a), BigInt(b)));
  return rounded(type, of.float(a as number, b as number));
}
