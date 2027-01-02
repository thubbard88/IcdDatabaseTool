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

export type TraceValue<V = PortValue> = V | V[];
export interface TracePort { name: string; type: string; length?: number }
export interface TraceRow<V = PortValue> { line: number; inputs: Record<string, TraceValue<V>>; outputs: Record<string, TraceValue<V>> }
export interface Trace<V = PortValue> { dt: number; in: TracePort[]; out: TracePort[]; rows: TraceRow<V>[] }
/** Reads one value of a type. It gives nothing for a text that is no such value. */
export type ReadValue<V> = (type: string, text: string) => V | undefined;

const NUMBERS: Record<string, number> = { nan: NaN, inf: Infinity, '-inf': -Infinity };
const DECIMAL = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/;
const WHOLE = new Set(['int64', 'uint64']);

const readValue: ReadValue<PortValue> = (type, text) => {
  if (type === 'boolean') return text === '1' ? true : text === '0' ? false : undefined;
  if (WHOLE.has(type)) return /^-?\d+$/.test(text) ? BigInt(text) : undefined;
  if (Object.hasOwn(NUMBERS, text)) return NUMBERS[text];
  // Number() also reads 0x10 and Infinity, and makes 1e400 infinite.
  return DECIMAL.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined;
};

/** `read` is for those who hold a value in another way, such as an int64 as a bigint. */
export function readTrace(text: string): Trace;
export function readTrace<V>(text: string, read: ReadValue<V>): Trace<V>;
export function readTrace(text: string, read: ReadValue<unknown> = readValue): Trace<unknown> {
  let dt: number | undefined;
  const ports: { in?: TracePort[]; out?: TracePort[] } = {};
  const rows: TraceRow<unknown>[] = [];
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
        return Object.fromEntries(of.map((p, n) => [p.name, valueOf(values[n], p, read, fail)]));
      };
      rows.push({ line: i + 1, inputs: side(halves[0], ports.in!), outputs: side(halves[1], ports.out!) });
    }
  });
  if (dt === undefined || !ports.in || !ports.out) throw new Error('The trace needs dt, in and out.');
  return { dt, in: ports.in, out: ports.out, rows };
}

function valueOf(text: string, { name, type, length }: TracePort, read: ReadValue<unknown>, fail: (why: string) => never): unknown {
  const one = (x: string): unknown => read(type, x) ?? fail(type === 'boolean' ? `${name} is a boolean and has to be 0 or 1, not "${x}".` : `${name} has to be a ${WHOLE.has(type) ? 'whole ' : ''}number, not "${x}".`);
  if (length === undefined) return one(text);
  const inside = /^\[(.*)\]$/.exec(text)?.[1] ?? fail(`${name} has to be a list such as [1,0], not "${text}".`);
  const values = inside.split(',').map(one);
  return values.length === length ? values : fail(`${name} needs ${length} values, not ${values.length}.`);
}
