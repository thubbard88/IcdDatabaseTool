import { readTrace, type Trace } from '../trace';
import { caseType, type ElementCase } from './cases';
import type { DataType, Scalar, Value } from './types';
import { carried, holds, isBaseType, isEnumeration, written } from './values';

/** Reads values of logic blocks from text: the rows of the cases, for the tests and for "Try it" (#450). */

/** One value of a trace, as the evaluator holds it: 64-bit integers as a bigint, and a float32 rounded. */
function readScalar(type: string, text: string): Scalar | undefined {
  if (!isBaseType(type)) return undefined;
  if (type === 'boolean') return text === '1' ? true : text === '0' ? false : undefined;
  const special = { nan: NaN, inf: Infinity, '-inf': -Infinity }[text];
  return special !== undefined && holds(type, special) ? special : written(type, text);
}

export const readLogicTrace = (text: string): Trace<Scalar> => readTrace(text, readScalar);

const port = (name: string, text: string) => { const { base, length } = caseType(text); return `${name}:${carried(base)}${length ? `[${length}]` : ''}`; };

/** The rows of a case, read by the same reader as a trace. */
export function rowsOf(c: ElementCase<unknown>): { in: Value[]; out: Value }[] {
  const ins = c.in.map((t, i) => port(`p${i + 1}`, t));
  const trace = readLogicTrace([`dt ${c.dt ?? 1}`, `in ${ins.join(' ')}`, `out ${port('y', c.out)}`, ...c.rows].join('\n'));
  return trace.rows.map((r) => ({ in: c.in.map((_, i) => r.inputs[`p${i + 1}`]), out: r.outputs.y }));
}

/**
 * What a person typed for a port: one value, or for a vector its values with commas between them. A boolean is true, false, 1
 * or 0, and a value of an enumeration its name or its number. Nothing when the text is no such value.
 */
export function typedValue({ base, length }: DataType, text: string): Value | undefined {
  const one = (x: string): Scalar | undefined => {
    if (isEnumeration(base)) return readScalar(base.base, base.values.find((v) => v.name === x)?.number ?? x);
    return readScalar(base, base === 'boolean' ? ({ true: '1', false: '0' }[x] ?? x) : x);
  };
  const parts = text.replace(/^\s*\[|\]\s*$/g, '').split(',').map((x) => x.trim());
  const values = parts.map(one);
  if (values.some((v) => v === undefined) || parts.length !== (length ?? 1)) return undefined;
  return length === undefined ? values[0] : (values as Scalar[]);
}
