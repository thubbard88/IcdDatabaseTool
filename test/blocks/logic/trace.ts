import type { Scalar, Shape, Value, ValueType } from '../../../src/core/blocks/logic/types';
import { isValueType } from '../../../src/core/blocks/logic/values';

/**
 * Reads a trace: what goes in and what has to come out, step by step. To be joined with test/blocks/trace.ts of #445.
 *   # a comment
 *   dt 0.5
 *   in a:float64 v:boolean[3]
 *   out y:boolean
 *   1.5 [1,0,1] | 0
 */
export interface Trace {
  dt: number;
  in: Record<string, Shape>;
  out: Record<string, Shape>;
  rows: { line: number; in: Record<string, Value>; out: Record<string, Value> }[];
}

function scalar(type: ValueType, text: string): Scalar {
  if (type === 'boolean') {
    if (text !== '0' && text !== '1') throw new Error(`${text} is not 0 or 1.`);
    return text === '1';
  }
  if (type === 'int64' || type === 'uint64') return BigInt(text);
  const n = text === 'nan' ? NaN : text === 'inf' ? Infinity : text === '-inf' ? -Infinity : Number(text);
  if (Number.isNaN(n) && text !== 'nan') throw new Error(`${text} is not a number.`);
  return type === 'float32' ? Math.fround(n) : n;
}

function shapes(text: string): Record<string, Shape> {
  return Object.fromEntries(text.split(/\s+/).filter(Boolean).map((one) => {
    const [, name, type, length] = /^(\w+):(\w+)(?:\[(\d+)\])?$/.exec(one) ?? [];
    if (!name || !isValueType(type)) throw new Error(`"${one}" is not name:type.`);
    return [name, { type, ...(length ? { length: Number(length) } : {}) }];
  }));
}

function values(text: string, of: Record<string, Shape>): Record<string, Value> {
  const cells = text.split(/\s+/).filter(Boolean), names = Object.keys(of);
  if (cells.length !== names.length) throw new Error(`${cells.length} values for ${names.length} names.`);
  return Object.fromEntries(names.map((name, i) => {
    const { type, length } = of[name], cell = cells[i];
    if (length === undefined) return [name, scalar(type, cell)];
    const list = /^\[(.*)\]$/.exec(cell)?.[1].split(',').map((x) => scalar(type, x));
    if (list?.length !== length) throw new Error(`${cell} is not a vector of ${length}.`);
    return [name, list];
  }));
}

export function readTrace(text: string): Trace {
  const trace: Trace = { dt: NaN, in: {}, out: {}, rows: [] };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    try {
      const [, word, rest] = /^(dt|in|out)\b(.*)$/.exec(line) ?? [];
      if (word === 'dt') trace.dt = Number(rest);
      else if (word) trace[word as 'in' | 'out'] = shapes(rest);
      else {
        const sides = line.split('|');
        if (sides.length !== 2) throw new Error('A row needs one "|".');
        trace.rows.push({ line: i + 1, in: values(sides[0], trace.in), out: values(sides[1], trace.out) });
      }
    } catch (e) { throw new Error(`Line ${i + 1}: ${(e as Error).message}`); }
  });
  if (!(trace.dt > 0) || !trace.rows.length) throw new Error('A trace needs dt and at least one row.');
  return trace;
}
