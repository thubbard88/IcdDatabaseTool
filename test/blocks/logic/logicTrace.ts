import { caseType, type ElementCase } from '../../../src/core/blocks/logic/cases';
import type { Scalar, Value } from '../../../src/core/blocks/logic/types';
import { carried, holds, isBaseType, rounded } from '../../../src/core/blocks/logic/values';
import { readTrace, type Trace } from '../trace';

/** One value of a trace, as the evaluator holds it: 64-bit integers as a bigint, and a float32 rounded. */
function readScalar(type: string, text: string): Scalar | undefined {
  if (!isBaseType(type)) return undefined;
  if (type === 'boolean') return text === '1' ? true : text === '0' ? false : undefined;
  const special = { nan: NaN, inf: Infinity, '-inf': -Infinity }[text];
  if (special === undefined && !/^-?[\d.]+(e[+-]?\d+)?$/i.test(text)) return undefined;
  const value = type === 'int64' || type === 'uint64' ? BigInt(text) : rounded(type, special ?? Number(text));
  return holds(type, value) ? value : undefined;
}

export const readLogicTrace = (text: string): Trace<Scalar> => readTrace(text, readScalar);

const port = (name: string, text: string) => { const { base, length } = caseType(text); return `${name}:${carried(base)}${length ? `[${length}]` : ''}`; };

/** The rows of a case, read by the same reader as a trace. */
export function rowsOf(c: ElementCase<unknown>): { in: Value[]; out: Value }[] {
  const ins = c.in.map((t, i) => port(`p${i + 1}`, t));
  const trace = readLogicTrace([`dt ${c.dt ?? 1}`, `in ${ins.join(' ')}`, `out ${port('y', c.out)}`, ...c.rows].join('\n'));
  return trace.rows.map((r) => ({ in: c.in.map((_, i) => r.inputs[`p${i + 1}`]), out: r.outputs.y }));
}
/** The value at one place. One value that goes with a vector is used for each place. */
export const atPlace = (v: Value, place: number): Scalar => (Array.isArray(v) ? v[place] : v as Scalar);
