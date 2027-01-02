import type { Choices } from './choices';
import type { Comparison, IntegerType, Scalar, ValueType } from './basics';

/** What a type holds, and arithmetic on single values. What each element computes is in elements/. */

const INTEGERS: Record<IntegerType, { bits: number; signed: boolean }> = {
  int8: { bits: 8, signed: true }, int16: { bits: 16, signed: true }, int32: { bits: 32, signed: true }, int64: { bits: 64, signed: true },
  uint8: { bits: 8, signed: false }, uint16: { bits: 16, signed: false }, uint32: { bits: 32, signed: false }, uint64: { bits: 64, signed: false },
};

const isInteger = (type: ValueType): type is IntegerType => Object.hasOwn(INTEGERS, type);
export const isFloat = (type: ValueType) => type === 'float32' || type === 'float64';
export const isValueType = (type: string): type is ValueType => type === 'boolean' || type === 'float32' || type === 'float64' || Object.hasOwn(INTEGERS, type);

function range(type: IntegerType): [least: bigint, most: bigint] {
  const { bits, signed } = INTEGERS[type];
  const above = 1n << BigInt(signed ? bits - 1 : bits);
  return [signed ? -above : 0n, above - 1n];
}

/** Whether the type can hold exactly this value. */
export function holds(type: ValueType, value: unknown): value is Scalar {
  if (type === 'boolean') return typeof value === 'boolean';
  if (!isInteger(type)) return typeof value === 'number' && (type === 'float64' || Number.isNaN(value) || Math.fround(value) === value);
  if (INTEGERS[type].bits === 64 ? typeof value !== 'bigint' : !Number.isInteger(value)) return false;
  const [least, most] = range(type);
  const whole = BigInt(value as number | bigint);
  return whole >= least && whole <= most;
}

/**
 * A value that a person wrote as an option, as the type holds it. A float32 takes the nearest value. Nothing where the
 * type cannot hold it: not finite, out of range, not whole, or so small that it would become 0.
 */
export function written(type: ValueType, value: unknown): Scalar | undefined {
  if (isFloat(type)) {
    if (typeof value !== 'number') return undefined;
    const held = type === 'float32' ? Math.fround(value) : value;
    return Number.isFinite(held) && (held !== 0 || value === 0) ? held : undefined;
  }
  return holds(type, value) ? value : undefined;
}

/** The open question about NaN: what a comparison gives when one of its values, or both, is a NaN. Only here. */
export function compareNan(op: Comparison, answer: Choices['nan']): boolean {
  return answer === 'true' || op === '!=';
}

/** A result in floating point, as the type holds it. */
export const rounded = (type: ValueType, exact: number) => (type === 'float32' ? Math.fround(exact) : exact);

/** The open question about overflow: an exact whole result, as the type holds it. Only here. */
export function integer(type: IntegerType, exact: bigint, overflow: Choices['overflow']): Scalar {
  const { bits, signed } = INTEGERS[type];
  const [least, most] = range(type);
  const held = overflow === 'wrap' ? (signed ? BigInt.asIntN(bits, exact) : BigInt.asUintN(bits, exact)) : exact < least ? least : exact > most ? most : exact;
  return bits === 64 ? held : Number(held);
}

/** One operation in both forms. For an operation on one value, b is the same value again. */
export interface Operation {
  float(a: number, b: number): number;
  /** The exact result. It is brought back into the type afterwards. */
  whole(a: bigint, b: bigint): bigint;
}

/** One operation, rounded or brought back into its type at once. */
export function arithmetic(of: Operation, type: ValueType, a: Scalar, b: Scalar, { overflow }: Choices): Scalar {
  if (isInteger(type)) return integer(type, of.whole(BigInt(a), BigInt(b)), overflow);
  return rounded(type, of.float(a as number, b as number));
}
