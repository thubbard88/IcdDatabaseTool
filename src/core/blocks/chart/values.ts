import type { IntegerType, NumberType, ValueType } from '../logic/basics';
import { isInteger, isValueType, numberIn, unwritten, type Held } from '../logic/values';
import type { Value } from './condition';
import type { ChartPort } from './types';

/** What a value that a person typed is in the type of a port. What a type holds is in logic/values.ts, for charts and logic alike. */

/** What a chart can read or set: nothing for a struct, an opaque type and every other one. */
export function kindOf({ type, enumeration }: ChartPort): 'boolean' | 'number' | 'enumeration' | undefined {
  if (!isValueType(type)) return undefined;
  if (enumeration) return type !== 'boolean' && isInteger(type) ? 'enumeration' : undefined;
  return type === 'boolean' ? 'boolean' : 'number';
}

/** The type as a person knows it: of an enumeration its name, and not the type below it. An array of one is not one. */
export const typeName = (p: ChartPort) => (kindOf(p) === 'enumeration' ? p.enumeration!.name : p.type);

/** What chartOf gives as the type of a port that has none that is right. No type can have such a name. */
export const NO_TYPE = 'no type';
export const GONE_TYPE = 'a type that is gone';
export const WRONG_ENUMERATION = 'an enumeration that is wrong itself';
export const WRONG_LENGTH = 'an array without a right length';
/** Such a port is one fault itself. So nothing is said of each condition and action that uses it. */
export const isUntyped = ({ type }: ChartPort) => type === NO_TYPE || type === GONE_TYPE || type === WRONG_ENUMERATION || type === WRONG_LENGTH;

export const sameType = (a: ChartPort, b: ChartPort) => a.type === b.type && a.enumeration?.id === b.enumeration?.id;

/** A value to show in a message. Not the first of the list, because the place in a list says nothing (R29). */
export const exampleOf = ({ enumeration: e }: ChartPort) => `${e!.name}::${e!.values.map((v) => v.name).sort()[0] ?? 'Value'}`;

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
  const wrong = (why: string) => ({ why: `The first value of the out port "${port.name}" is wrong. ${why}` });
  // No action can set a port of another type, so what it has is not the matter of the chart.
  if (!kind) return { value: 0 };
  if (kind === 'enumeration') {
    const chosen = enumeration!.values.find((v) => v.id === initial);
    if (initial !== undefined && !chosen) return wrong(`${enumeration!.name} does not have this value.`);
    if (chosen) { const held = valueNumber(port, chosen); return 'why' in held ? wrong(held.why) : held; }
  }
  if (initial === undefined) {
    const value = unwritten(enumeration ? { ...enumeration, base: type as IntegerType } : type as ValueType);
    return value === undefined ? { why: `The out port "${port.name}" is ${typeName(port)}, which has no value with the number 0. Choose its first value.` } : { value };
  }
  if (kind === 'boolean') return initial === 'true' || initial === 'false' ? { value: initial === 'true' } : wrong(`It can only be true or false, not ${initial}.`);
  const held = numberIn(type as NumberType, initial);
  return 'why' in held ? wrong(held.why) : held;
}
