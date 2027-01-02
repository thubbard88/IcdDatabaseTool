import { sameUnit } from '../../units';
import type { Shape } from './basics';
import type { Fed } from './definition';
import { isValueType } from './values';

/** The rules on types, units and lengths that the elements and the ports of the block share. Each gives a sentence, or nothing. */

export const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1;
const sizeOf = (s: Shape) => (s.length === undefined ? 'one value' : `a vector of ${s.length}`);
export const isNumber = (s: Shape) => s.type !== 'boolean';

/** Checks on what an element or a port states itself. They give what goes after its name. */
export const typeWrong = ({ type }: Shape) => (isValueType(type) ? undefined : `has the type ${type as string}, which a logic block does not know.`);
export const lengthWrong = ({ type, length }: Shape) => (!isValueType(type) || length === undefined || isCount(length) ? undefined : 'needs a length that is a whole number, 1 or more.');

/** Only the shape, without what else is there. */
export const stated = ({ type, length, unit }: Shape): Shape => ({ type, ...(length === undefined ? {} : { length }), ...(unit === undefined ? {} : { unit }) });

export const notBoolean = (it: string, fed: readonly Fed[]): string | undefined => {
  const f = fed.find(isNumber);
  return f && `${it}: ${f.name} is ${f.type}. It has to be boolean. Use a comparison first.`;
};
export const notNumber = (it: string, fed: readonly Fed[]): string | undefined => {
  const f = fed.find((x) => !isNumber(x));
  return f && `${it}: ${f.name} is boolean. It has to be a number.`;
};

/** Vectors have the same length. One value goes with any vector. */
export function lengthProblem(it: string, fed: readonly Fed[]): string | undefined {
  const first = fed.find((f) => f.length !== undefined);
  const other = first && fed.find((f) => f.length !== undefined && f.length !== first.length);
  return other && `${it}: ${first.name} is ${sizeOf(first)} and ${other.name} is ${sizeOf(other)}. Vectors need the same length.`;
}

/** The same type and the same unit. Nothing is converted, because nobody would see it in the diagram. */
export function pairProblem(it: string, [a, b]: readonly Fed[]): string | undefined {
  if (a.type !== b.type) return `${it}: ${a.name} is ${a.type} and ${b.name} is ${b.type}. Both need the same type.`;
  return isNumber(a) ? unitProblem(it, a, b) : undefined;
}

function unitProblem(it: string, a: Fed, b: Fed): string | undefined {
  const [x, y] = [a, b].map((s) => s.unit?.trim() ?? '');
  const says = (f: Fed, unit: string) => `${f.name} ${unit ? `is in ${unit}` : 'has no unit'}`;
  return sameUnit(x, y) ? undefined : `${it}: ${says(a, x)} and ${says(b, y)}. Both need the same unit.`;
}

/** A unit delay and a port of the block state what they carry. What arrives has to be just that. */
export function carries(it: string, s: Shape, f: Fed): string | undefined {
  if (f.type !== s.type) return `${it} is ${s.type}, and ${f.name} is ${f.type}. Both need the same type.`;
  if (f.length !== s.length) return `${it} is ${sizeOf(s)}, and ${f.name} is ${sizeOf(f)}. Both need the same length.`;
  return isNumber(s) ? unitProblem(it, { ...s, name: 'it' }, f) : undefined;
}

/** A result of this type, as long as the vectors that go in. Only a number has a unit. */
export function sized(fed: readonly Fed[], { type, unit }: Shape): Shape {
  return stated({ type, length: fed.find((f) => f.length !== undefined)?.length, unit: type === 'boolean' ? undefined : unit });
}

/** For an element that takes booleans and gives booleans, value by value. */
export const booleans = (fed: readonly Fed[], it: string): Shape | string => notBoolean(it, fed) ?? lengthProblem(it, fed) ?? sized(fed, { type: 'boolean' });
