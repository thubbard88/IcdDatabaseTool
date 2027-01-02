import type { PortValue } from '../../src/core/blocks/chart/step';

/**
 * Reads a trace: what goes into a block at each step, and what has to come out. The form is plain text, so that the tests of
 * the generated C++ read the same files.
 *
 *     # a comment
 *     dt 0.01
 *     in fast:boolean speed:float32 votes:boolean[3]
 *     out on:boolean
 *     1 3.5 [1,0,1] | 0
 *
 * An int64 and a uint64 are a bigint. A value of an enumeration is its number, and its type is the one below it.
 */

export type TraceValue = PortValue | PortValue[];
export interface TracePort { name: string; type: string; length?: number }
export interface TraceRow { line: number; inputs: Record<string, TraceValue>; outputs: Record<string, TraceValue> }
export interface Trace { dt: number; in: TracePort[]; out: TracePort[]; rows: TraceRow[] }

const NUMBERS: Record<string, number> = { nan: NaN, inf: Infinity, '-inf': -Infinity };

export function readTrace(text: string): Trace {
  let dt: number | undefined;
  const ports: { in?: TracePort[]; out?: TracePort[] } = {};
  const rows: TraceRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const fail = (why: string): never => { throw new Error(`Line ${i + 1} of the trace: ${why}`); };
    const [word, ...rest] = line.split(/\s+/);
    if (word === 'dt') {
      if (dt !== undefined) fail('a second dt.');
      dt = Number(rest[0]);
      if (rest.length !== 1 || !(dt > 0) || !Number.isFinite(dt)) fail('dt needs one number above 0.');
    } else if (word === 'in' || word === 'out') {
      if (ports[word]) fail(`a second line "${word}".`);
      if (rows.length) fail(`"${word}" has to stand before the rows.`);
      ports[word] = rest.map((p) => {
        const [, name, type, length] = /^(\w+):(\w+)(?:\[(\d+)\])?$/.exec(p) ?? fail(`"${p}" is not <name>:<type>.`);
        return { name, type, ...(length ? { length: Number(length) } : {}) };
      });
    } else {
      if (dt === undefined || !ports.in || !ports.out) fail('dt, in and out have to stand before the rows.');
      const halves = line.split('|');
      if (halves.length !== 2) fail('a row needs one "|".');
      const side = (half: string, of: TracePort[]) => {
        const values = half.trim() ? half.trim().split(/\s+/) : [];
        if (values.length !== of.length) fail(`${values.length} values for ${of.length} ports.`);
        return Object.fromEntries(of.map((p, n) => [p.name, valueOf(values[n], p, fail)]));
      };
      rows.push({ line: i + 1, inputs: side(halves[0], ports.in!), outputs: side(halves[1], ports.out!) });
    }
  });
  if (dt === undefined || !ports.in || !ports.out) throw new Error('The trace needs dt, in and out.');
  return { dt, in: ports.in, out: ports.out, rows };
}

function valueOf(text: string, { name, type, length }: TracePort, fail: (why: string) => never): TraceValue {
  const one = (x: string): PortValue => {
    if (type === 'boolean') return x === '1' ? true : x === '0' ? false : fail(`${name} is a boolean and has to be 0 or 1, not "${x}".`);
    if (type === 'int64' || type === 'uint64') return /^-?\d+$/.test(x) ? BigInt(x) : fail(`${name} has to be a whole number, not "${x}".`);
    const n = Object.hasOwn(NUMBERS, x) ? NUMBERS[x] : x === '' ? NaN : Number(x);
    return Number.isNaN(n) && x !== 'nan' ? fail(`${name} has to be a number, not "${x}".`) : n;
  };
  if (length === undefined) return one(text);
  const inside = /^\[(.*)\]$/.exec(text)?.[1] ?? fail(`${name} has to be a list such as [1,0], not "${text}".`);
  const values = inside.split(',').map(one);
  return values.length === length ? values : fail(`${name} needs ${length} values, not ${values.length}.`);
}
