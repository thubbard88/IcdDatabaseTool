import type { CodecOptions } from './cCodec';
import { bitCounts, isPlain, mayBeInvalid, rangeCounts, typeCounts, type WireField, type WireFrame } from './wireFrames';

/**
 * Test vectors for the wire codecs, with results that are worked out here and not by the C code. It follows
 * docs/wire-codecs.md a bit at a time, where the C code moves whole pieces.
 */

export type Status = 'OK' | 'LENGTH' | 'PARITY' | 'LABEL' | 'RANGE' | 'NAN' | 'UNDEFINED' | 'RESERVED' | 'NO_INVALID';
/** Engineering values by member. An integer type has a bigint, and NAME_valid is there for a field that can be invalid. */
export type Values = Record<string, number | bigint | boolean>;
export interface Result { status: Status; /** Of the field that was refused. */ field?: number }
export interface Encoded extends Result { data?: number[] }
export interface Decoded extends Result { values?: Values }

const roundAway = (x: number) => { const n = Math.trunc(x); return Math.abs(x - n) >= 0.5 ? n + Math.sign(x) : n; };
const as = (type: string, n: number) => (type === 'float' ? Math.fround(n) : n);
const most = (type: string) => (type === 'float' ? 3.4028234663852886e38 : Number.MAX_VALUE);
const isCode = (f: WireField, n: bigint) => f.invalid.some((x) => BigInt(x) === n) || f.reserved.some((r) => n >= BigInt(r.from) && n <= BigInt(r.to));

/** The bits of a value as one unsigned number. */
function toBits(f: WireField, v: Values, clip: boolean): bigint | Status {
  const given = v[f.name];
  const n = f.bits.length;
  if (f.raw.kind === 'float') {
    const [lo, hi] = [f.limits?.min ?? -most(f.raw.type), f.limits?.max ?? most(f.raw.type)];
    if (Number.isNaN(given)) return 'NAN';
    const exact = ((given as number) - f.offset) / f.scale;
    let x = Math.abs(exact) > most(f.raw.type) ? Math.sign(exact) * Infinity : as(f.raw.type, exact);
    if (x < lo || x > hi) { if (!clip) return 'RANGE'; x = x < lo ? lo : hi; }
    const view = new DataView(new ArrayBuffer(8));
    if (n === 32) { view.setFloat32(0, x); return BigInt(view.getUint32(0)); }
    view.setFloat64(0, x);
    return view.getBigUint64(0);
  }
  let count: bigint;
  if (mayBeInvalid(f) && !v[`${f.name}_valid`]) {
    if (!f.invalid.length) return 'NO_INVALID';
    count = BigInt(f.invalid[0]);
  } else {
    if (f.values) count = typeof given === 'boolean' ? BigInt(given) : (given as bigint);
    else {
      const { from, to } = rangeCounts(f);
      if (typeof given === 'bigint' && isPlain(f)) count = given;
      else {
        if (Number.isNaN(given)) return 'NAN';
        const x = roundAway((Number(given) - f.offset) / f.scale);
        count = Number.isFinite(x) ? BigInt(x) : x < 0 ? from - 1n : to + 1n;
      }
      if (count < from || count > to) { if (!clip) return 'RANGE'; count = count < from ? from : to; }
    }
    if (isCode(f, count)) return 'RESERVED';
    if (f.values && !f.values.some((x) => BigInt(x.count) === count)) return 'UNDEFINED';
  }
  return BigInt.asUintN(n, count);
}

/** Puts the parts of a word that are not values in place. */
function finish(f: WireFrame, wire: bigint, options: CodecOptions): bigint {
  if (!f.label || !f.parity) return wire;
  const at = options.label === 'number' ? [...f.label].reverse() : f.label;
  at.forEach((p, i) => { if ((f.address >> i) & 1) wire |= 1n << BigInt(p); });
  const ones = [...wire.toString(2)].filter((x) => x === '1').length;
  return ones % 2 === (f.parity.kind === 'odd' ? 0 : 1) ? wire | (1n << BigInt(f.parity.bit)) : wire;
}
const bytesOf = (wire: bigint, n: number) => Array.from({ length: n }, (_, i) => Number((wire >> BigInt(8 * i)) & 255n));

/** The bytes of a frame; for a word, its lowest bits are in the first. */
export function encodeModel(f: WireFrame, v: Values, options: CodecOptions): Encoded {
  let wire = 0n;
  for (const [field, x] of f.fields.entries()) {
    const bits = toBits(x, v, options.outOfRange === 'clip');
    if (typeof bits === 'string') return { status: bits, field };
    x.bits.forEach((p, i) => { if ((bits >> BigInt(i)) & 1n) wire |= 1n << BigInt(p); });
  }
  return { status: 'OK', data: bytesOf(finish(f, wire, options), f.bytes) };
}

export function decodeModel(f: WireFrame, data: number[], options: CodecOptions): Decoded {
  if (data.length !== f.bytes) return { status: 'LENGTH' };
  const wire = data.reduce((n, b, i) => n | (BigInt(b) << BigInt(8 * i)), 0n);
  if (f.parity) {
    const odd = [...wire.toString(2)].filter((x) => x === '1').length % 2 === 1;
    if (odd !== (f.parity.kind === 'odd')) return { status: 'PARITY' };
    if ((wire & 255n) !== (finish(f, 0n, options) & 255n)) return { status: 'LABEL' };
  }
  const values: Values = {};
  for (const [field, x] of f.fields.entries()) {
    const bits = x.bits.reduce((n, p, i) => n | (((wire >> BigInt(p)) & 1n) << BigInt(i)), 0n);
    if (x.raw.kind === 'float') {
      const view = new DataView(new ArrayBuffer(8));
      if (x.bits.length === 32) view.setUint32(0, Number(bits)); else view.setBigUint64(0, bits);
      const raw = x.bits.length === 32 ? view.getFloat32(0) : view.getFloat64(0);
      if (Number.isNaN(raw)) return { status: 'NAN', field };
      const value = raw * x.scale + x.offset;
      if (raw < (x.limits?.min ?? -most(x.raw.type)) || raw > (x.limits?.max ?? most(x.raw.type)) || Math.abs(value) > most(x.value.type)) return { status: 'RANGE', field };
      values[x.name] = as(x.value.type, value);
      continue;
    }
    const count = x.raw.kind === 'signed' ? BigInt.asIntN(x.bits.length, bits) : bits;
    const zero = x.value.kind === 'bool' ? false : x.value.kind === 'real' ? 0 : 0n;
    if (mayBeInvalid(x)) values[`${x.name}_valid`] = !isCode(x, count);
    if (isCode(x, count)) { values[x.name] = zero; continue; }
    if (x.values) {
      if (!x.values.some((v) => BigInt(v.count) === count)) return { status: 'UNDEFINED', field };
    } else if (count < rangeCounts(x).from || count > rangeCounts(x).to) return { status: 'RANGE', field };
    values[x.name] = x.value.kind === 'bool' ? count === 1n : x.value.kind === 'real' ? as(x.value.type, Number(count) * x.scale + x.offset) : count * BigInt(x.scale) + BigInt(x.offset);
  }
  return { status: 'OK', values };
}

// ---------------------------------------------------------------------------

export interface Vector {
  name: string;
  kind: 'nominal' | 'limit' | 'error';
  /** Given to `encode`. */
  values?: Values;
  encode?: Encoded;
  /** Given to `decode`: what `encode` makes, or bytes that no sender should send. */
  data?: number[];
  decode?: Decoded;
}

/** The value that a count stands for. */
function valueAt(f: WireField, count: bigint): number | bigint | boolean {
  if (f.value.kind === 'bool') return count !== 0n;
  return f.value.kind === 'real' ? as(f.value.type, Number(count) * f.scale + f.offset) : count * BigInt(f.scale) + BigInt(f.offset);
}

export function vectorsOf(f: WireFrame, options: CodecOptions): Vector[] {
  const out: Vector[] = [];
  const nominal: Values = {};
  for (const x of f.fields) {
    if (mayBeInvalid(x)) nominal[`${x.name}_valid`] = true;
    if (x.raw.kind === 'float') { nominal[x.name] = as(x.value.type, x.limits ? ((x.limits.min + x.limits.max) / 2) * x.scale + x.offset : 1.5 * x.scale + x.offset); continue; }
    const { from, to } = rangeCounts(x);
    // About a third of the way, so that few bits are alike. A count that says "invalid" is no value.
    let count = x.values ? BigInt(x.values[x.values.length - 1].count) : from + (to - from) / 3n;
    for (let i = 0; !x.values && i < 1000 && isCode(x, count) && count < to; i++) count += 1n;
    nominal[x.name] = valueAt(x, count);
  }
  const both = (name: string, kind: Vector['kind'], change: Values) => {
    const values = { ...nominal, ...change };
    const encode = encodeModel(f, values, options);
    out.push({ name, kind, values, encode, ...(encode.data ? { data: encode.data, decode: decodeModel(f, encode.data, options) } : {}) });
  };
  const received = (name: string, data: number[]) => out.push({ name, kind: 'error', data, decode: decodeModel(f, data, options) });
  both('nominal', 'nominal', {});
  const good = out[0].data;

  for (const x of f.fields) {
    if (x.raw.kind === 'float') {
      const { min, max } = x.limits ?? { min: -most(x.raw.type), max: most(x.raw.type) };
      // With a scale the largest raw value has no engineering value.
      if (x.limits || isPlain(x)) for (const [name, v] of [['lowest', min], ['highest', max]] as const) both(`${x.name} ${name}`, 'limit', { [x.name]: as(x.value.type, v * x.scale + x.offset) });
    } else if (x.values) {
      for (const v of x.values) both(`${x.name} ${v.name}`, 'limit', { [x.name]: valueAt(x, BigInt(v.count)) });
    } else {
      const { from, to } = rangeCounts(x);
      both(`${x.name} lowest`, 'limit', { [x.name]: valueAt(x, from) });
      both(`${x.name} highest`, 'limit', { [x.name]: valueAt(x, to) });
      for (const n of [-1n, 0n, 1n]) if (n > from && n < to) both(`${x.name} at count ${n}`, 'limit', { [x.name]: valueAt(x, n) });
    }
    if (x.value.kind === 'real') {
      both(`${x.name} not a number`, 'error', { [x.name]: NaN });
      both(`${x.name} infinite`, 'error', { [x.name]: Infinity });
      both(`${x.name} minus infinite`, 'error', { [x.name]: -Infinity });
    }
    if (x.raw.kind === 'float') continue;
    const can = bitCounts(x);
    if (!x.values) {
      const { from, to } = rangeCounts(x);
      for (const [name, n] of [['below its range', from - 1n], ['above its range', to + 1n]] as const) {
        const value = valueAt(x, n);
        const type = x.value.kind === 'integer' ? typeCounts(x.value.type) : undefined;
        if (!type || ((value as bigint) >= type.from && (value as bigint) <= type.to)) both(`${x.name} ${name}`, 'error', { [x.name]: value });
      }
    }
    if (mayBeInvalid(x)) both(`${x.name} marked as not valid`, 'error', { [`${x.name}_valid`]: false });
    // Counts that only a receiver sees, put into a good frame.
    const odd = [...x.invalid, ...x.reserved.flatMap((r) => [r.from, r.to])].map(BigInt);
    const known = new Set([...odd, ...(x.values ?? []).map((v) => BigInt(v.count))]);
    const unlisted = x.values && [can.from, can.to, ...Array.from({ length: x.values.length + odd.length + 1 }, (_, i) => BigInt(i))].find((n) => n >= can.from && n <= can.to && !known.has(n));
    const outside = x.range ? [rangeCounts(x).from - 1n, rangeCounts(x).to + 1n].filter((n) => n >= can.from && n <= can.to) : [];
    for (const n of new Set(x.value.kind === 'bool' ? [] : odd)) {
      const value = valueAt(x, n);
      const type = x.value.type;
      if (x.value.kind !== 'integer' || ((value as bigint) >= typeCounts(type).from && (value as bigint) <= typeCounts(type).to)) both(`${x.name} sent as count ${n}`, 'error', { [x.name]: value });
    }
    if (good) for (const n of new Set([...odd, ...(unlisted === undefined ? [] : [unlisted]), ...outside])) received(`${x.name} received as count ${n}`, withCount(f, good, x, n, options));
  }
  if (good && f.parity) {
    received('parity wrong', [...good.slice(0, 3), good[3] ^ 0x80]);
    received('another label', [good[0] ^ 3, ...good.slice(1)]);
  } else if (good) {
    received('one byte short', good.slice(0, -1));
    received('one byte long', [...good, 0]);
    received('no bytes', []);
  }
  return out;
}

/** The same frame with another count in one field, and the parity to go with it. */
function withCount(f: WireFrame, data: number[], x: WireField, count: bigint, options: CodecOptions): number[] {
  let wire = data.reduce((n, b, i) => n | (BigInt(b) << BigInt(8 * i)), 0n);
  if (f.parity) wire &= ~(1n << BigInt(f.parity.bit));
  x.bits.forEach((p, i) => { wire &= ~(1n << BigInt(p)); wire |= ((count >> BigInt(i)) & 1n) << BigInt(p); });
  return bytesOf(finish(f, wire, options), f.bytes);
}
