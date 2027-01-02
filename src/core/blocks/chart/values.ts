import type { NumberType, Scalar } from '../logic/basics';
import { isInteger, isValueType, rounded, wrapped } from '../logic/values';
import type { Value } from './condition';
import type { ChartPort } from './types';

/** What a value that a person typed is in the type of a port. What a type holds is in logic/values.ts, for charts and logic alike. */

/** The value, or a whole sentence that says why there is none. */
export type Held = { value: Scalar } | { why: string };

/** What a chart can read or set: nothing for a struct, an opaque type and every other one. */
export function kindOf({ type, enumeration }: ChartPort): 'boolean' | 'number' | 'enumeration' | undefined {
  if (!isValueType(type)) return undefined;
  if (enumeration) return type !== 'boolean' && isInteger(type) ? 'enumeration' : undefined;
  return type === 'boolean' ? 'boolean' : 'number';
}

/** The type as a person knows it: of an enumeration its name, and not the type below it. An array of one is not one. */
export const typeName = (p: ChartPort) => (kindOf(p) === 'enumeration' ? p.enumeration!.name : p.type);

export const sameType = (a: ChartPort, b: ChartPort) => a.type === b.type && a.enumeration?.id === b.enumeration?.id;

/** A value to show in a message. Not the first of the list, because the place in a list says nothing (R29). */
export const exampleOf = ({ enumeration: e }: ChartPort) => `${e!.name}::${e!.values.map((v) => v.name).sort()[0] ?? 'Value'}`;

const NUMBER = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/** A decimal number in the type, exact in all 64 bits for whole numbers. It is never cut (R23, R28). */
export function numberIn(type: NumberType, text: string): Held {
  const [, sign, before, after = '', exponent = '0'] = NUMBER.exec(text) ?? [];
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

/** What a typed value is for this port. The port has one of the kinds above. */
export function valueIn(v: Exclude<Value, { kind: 'name' }>, port: ChartPort): Held {
  const kind = kindOf(port);
  const is = `"${port.name}" is ${typeName(port)}`;
  if (v.kind === 'boolean') return kind === 'boolean' ? { value: v.value } : { why: `${is} and cannot be ${v.value}.` };
  if (v.kind === 'number') {
    if (kind === 'boolean') return { why: `${is}. It can only be true or false, not ${v.text}.` };
    if (kind === 'enumeration') return { why: `${is}, an enumeration. It needs a value with its type, as in ${exampleOf(port)}, and not the number ${v.text}.` };
    const held = numberIn(port.type as NumberType, v.text);
    return 'why' in held ? { why: `${is}. ${held.why}` } : held;
  }
  const e = port.enumeration;
  if (kind !== 'enumeration' || e!.name !== v.type) return { why: `${is} and cannot be ${v.type}::${v.name}.` };
  const named = e!.values.filter((x) => x.name === v.name);
  if (named.length !== 1) return { why: `${v.type} has ${named.length ? 'more than one' : 'no'} value "${v.name}".` };
  return valueNumber(port, named[0]);
}

function valueNumber(port: ChartPort, { name, number }: { name: string; number: string }): Held {
  const held = numberIn(port.type as NumberType, number);
  return 'why' in held ? { why: `The number of ${typeName(port)}::${name} is wrong. ${held.why}` } : held;
}

/** What an out port has before an action sets it for the first time (R16). */
export function firstValue(port: ChartPort): Held {
  const { initial, type, enumeration } = port;
  const kind = kindOf(port);
  const zero: Scalar = kind === 'boolean' ? false : type === 'int64' || type === 'uint64' ? 0n : 0;
  const wrong = (why: string) => ({ why: `The first value of the out port "${port.name}" is wrong. ${why}` });
  // No action can set a port of another type, so what it has is not the matter of the chart.
  if (!kind) return { value: 0 };
  if (kind === 'enumeration') {
    const chosen = enumeration!.values.find((v) => v.id === initial);
    if (initial !== undefined && !chosen) return wrong(`${enumeration!.name} has no value with the ID ${initial}.`);
    if (chosen) { const held = valueNumber(port, chosen); return 'why' in held ? wrong(held.why) : held; }
    const hasZero = enumeration!.values.some((v) => { const held = valueNumber(port, v); return 'value' in held && held.value === zero; });
    return hasZero ? { value: zero } : { why: `The out port "${port.name}" is ${enumeration!.name}, which has no value with the number 0. Choose its first value.` };
  }
  if (initial === undefined) return { value: zero };
  if (kind === 'boolean') return initial === 'true' || initial === 'false' ? { value: initial === 'true' } : wrong(`It can only be true or false, not ${initial}.`);
  const held = numberIn(type as NumberType, initial);
  return 'why' in held ? wrong(held.why) : held;
}
