import type { Bus, CodeField, CodeRange, Frame, Layout, LayoutField, Signal } from '../model/types';
import { codeEntries } from './frames';

/** Whether frames, layouts and encodings can hold what they are said to. */

const UNIT: Record<Layout['unit'], number> = { bit: 1, byte: 8 };
export const layoutBits = (l: Layout) => l.total * UNIT[l.unit];
const setting = (bus: Bus, label: string) => bus.settings.find(([k]) => k === label)?.[1] ?? '';
export const isCanFd = (bus: Bus) => bus.protocol === 'CAN' && /\bFD\b/i.test(setting(bus, 'Variant'));

const CAN_FD_SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
export const A429_WORD_BYTES = 4;

/** Largest payload of one frame, or undefined when the protocol sets none. */
export function payloadLimit(bus: Bus): { bytes: number; why: string } | undefined {
  if (bus.protocol === 'CAN') return isCanFd(bus) ? { bytes: 64, why: 'CAN FD' } : { bytes: 8, why: 'Classic CAN' };
  if (bus.protocol === 'ARINC 429') return { bytes: A429_WORD_BYTES, why: 'one ARINC 429 word' };
  if (bus.protocol === 'Ethernet') {
    const mtu = Number(/\d+/.exec(setting(bus, 'MTU').replace(/[ ,]/g, ''))?.[0] ?? 1500);
    return { bytes: mtu - 28, why: `one UDP datagram at an MTU of ${mtu}` };
  }
  return undefined;
}

/** What is wrong with a frame's size and the bounds of its fields. */
export function boundsProblems(bus: Bus, f: Frame): string[] {
  const out: string[] = [];
  const a429 = bus.protocol === 'ARINC 429';
  const bytes = f.payloadBytes ?? (a429 ? A429_WORD_BYTES : undefined);
  const limit = payloadLimit(bus);
  if (bytes !== undefined) {
    if (!Number.isInteger(bytes) || bytes < 0) out.push(`Payload is ${bytes} bytes. It must be a whole number, zero or more.`);
    else if (a429 && bytes !== A429_WORD_BYTES) out.push(`Payload is ${bytes} bytes, but an ARINC 429 word is always ${A429_WORD_BYTES}.`);
    else if (limit && bytes > limit.bytes) out.push(`Payload is ${bytes} bytes, but ${limit.why} carries at most ${limit.bytes}.`);
    else if (isCanFd(bus) && !CAN_FD_SIZES.includes(bytes)) out.push(`Payload is ${bytes} bytes, which is not a CAN FD length.`);
    if (f.code && f.code.bytes !== bytes) out.push(`Generated code declares ${f.code.bytes} bytes, but the frame carries ${bytes}.`);
  }
  const l = f.layout;
  if (!l) return out;
  const total = layoutBits(l);
  if (!(l.total > 0) || !Number.isInteger(l.total)) out.push(`Layout size is ${l.total} ${l.unit}s.`);
  if (bytes !== undefined && total > bytes * 8) out.push(`Layout is ${total} bits, but the frame carries ${bytes * 8}.`);
  // Positions are counted from zero here; the origin only changes the number shown.
  for (const x of l.fields) {
    if (!Number.isInteger(x.start) || x.start < 0) out.push(`${x.name} starts at ${l.unit} ${x.start}, before the frame.`);
    else if (!Number.isInteger(x.len) || x.len <= 0) out.push(`${x.name} is ${x.len} ${l.unit}s long.`);
    else if (x.start + x.len > l.total) out.push(`${x.name} ends at ${l.unit} ${x.start + x.len}, past the ${l.total} ${l.unit}s of the layout.`);
    for (const c of codeEntries(x)) {
      if (c.startBit === undefined && c.bitLength === undefined) continue;
      const { start, width } = codeSpan(l, x, c);
      if (!Number.isInteger(start) || start < 0) out.push(`${x.name}: code entry ${c.name} starts at bit ${start}, before the frame.`);
      else if (!Number.isInteger(width) || width <= 0) out.push(`${x.name}: code entry ${c.name} is ${width} bits long.`);
      else if (start + width > total) out.push(`${x.name}: code entry ${c.name} ends at bit ${start + width}, past the ${total} bits of the layout.`);
    }
  }
  return out;
}

/** Bits a code entry reads, from zero. */
export const codeSpan = (l: Layout, f: LayoutField, c: CodeField) => ({ start: c.startBit ?? f.start * UNIT[l.unit], width: c.bitLength ?? f.len * UNIT[l.unit] });

export interface Assessment {
  status: 'fits' | 'fails' | 'unassessed';
  /** Why it fails, with required and achievable values; or why it could not be judged. */
  reasons: string[];
}

const show = (n: number) => String(Number(n.toPrecision(9))).replace('-', '−');

/** Engineering values and step an integer or float encoding can hold. */
export function representable(c: CodeField, width: number): { min: number; max: number; step: (at: number) => number } | undefined {
  const scale = c.scale ?? 1;
  const offset = c.offset ?? 0;
  const int = /^([ui])(8|16|32|64)$/.exec(c.raw);
  if (int) {
    const bits = Math.min(width, Number(int[2]));
    const lo = int[1] === 'i' ? -(2 ** (bits - 1)) : 0;
    const hi = int[1] === 'i' ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
    const ends = [lo * scale + offset, hi * scale + offset];
    return { min: Math.min(...ends), max: Math.max(...ends), step: () => Math.abs(scale) };
  }
  const mantissa = c.raw === 'float' && width === 32 ? 23 : c.raw === 'double' && width === 64 ? 52 : undefined;
  if (mantissa === undefined) return undefined;
  const top = (mantissa === 23 ? 3.4028234663852886e38 : Number.MAX_VALUE) * Math.abs(scale);
  return {
    min: -top, max: top,
    // Spacing of floats at the raw value that stands for this engineering value.
    step: (at) => { const raw = Math.abs((at - offset) / scale); return raw === 0 ? 0 : 2 ** (Math.floor(Math.log2(raw)) - mantissa) * Math.abs(scale); },
  };
}

export const rangeOfCodes = (r: CodeRange) => (r.from === r.to ? String(r.from) : `${r.from} to ${r.to}`);

/** First and last raw count that stand for the signal's functional range. */
export function validCounts(s: Signal, c: CodeField): CodeRange | undefined {
  if (s.type === 'bool') return { from: 0, to: 1 };
  if (s.min === undefined || s.max === undefined || !/^[ui]/.test(c.raw) || c.scale === 0) return undefined;
  const ends = [s.min, s.max].map((v) => (v - (c.offset ?? 0)) / (c.scale ?? 1)).sort((a, b) => a - b);
  // Both ends of the range have to be sent, so round outwards, less the noise of decimal scales.
  return { from: Math.floor(ends[0] + 1e-6), to: Math.ceil(ends[1] - 1e-6) };
}

/** Invalid and reserved counts that also stand for a value of the signal. */
export function codeClashes(s: Signal, c: CodeField): string[] {
  const listed = s.type === 'enum' ? (s.enumValues ?? []).filter((v) => !v.reserved).map((v): CodeRange => ({ from: v.value, to: v.value })) : [validCounts(s, c)].filter((x) => !!x);
  const set = [...(c.invalid ?? []).map((n) => ({ what: 'invalid', from: n, to: n })), ...(c.reserved ?? []).map((r) => ({ what: 'reserved', ...r }))];
  return set.flatMap((x) => (listed.some((v) => x.from <= v.to && v.from <= x.to) ? [`count ${rangeOfCodes(x)} is set as ${x.what} but also stands for a value of the signal`] : []));
}

/** What one raw count means to a receiver. */
export function decodeRaw(s: Signal, c: CodeField, raw: number): { kind: 'value' | 'invalid' | 'reserved' | 'outside'; text: string } {
  if (c.invalid?.includes(raw)) return { kind: 'invalid', text: 'Invalid' };
  if (c.reserved?.some((r) => raw >= r.from && raw <= r.to)) return { kind: 'reserved', text: 'Reserved' };
  const named = s.enumValues?.find((v) => v.value === raw) ?? (s.type === 'bool' && (raw === 0 || raw === 1) ? { name: String(raw === 1), reserved: false } : undefined);
  if (s.type === 'enum' || s.type === 'bool') return !named ? { kind: 'outside', text: 'No meaning defined' } : named.reserved ? { kind: 'reserved', text: `Reserved, ${named.name}` } : { kind: 'value', text: named.name };
  const value = Number((raw * (c.scale ?? 1) + (c.offset ?? 0)).toPrecision(9));
  const text = `${show(value)}${s.unit ? ' ' + s.unit : ''}`;
  const ok = validCounts(s, c);
  return ok && (raw < ok.from || raw > ok.to) ? { kind: 'outside', text: `${text}, outside the functional range` } : { kind: 'value', text };
}

/** Checks one signal's encoding against its range and resolution. */
export function assess(s: Signal, l: Layout, f: LayoutField, c: CodeField | undefined): Assessment {
  const unassessed = (why: string): Assessment => ({ status: 'unassessed', reasons: [why] });
  if (!c) return unassessed('the field has no code entry, so its encoding is unknown');
  const { width } = codeSpan(l, f, c);
  if (!(width > 0)) return { status: 'fails', reasons: [`it has ${width} bits`] };
  const unit = s.unit ? ' ' + s.unit : '';
  const scale = c.scale ?? 1;
  if (scale === 0) return { status: 'fails', reasons: ['its scale is zero'] };
  const clashes = codeClashes(s, c);
  const clashed: Assessment = { status: 'fails', reasons: clashes };
  if (s.type === 'bool') return clashes.length ? clashed : { status: 'fits', reasons: [] };
  const range = representable(c, width);
  if (s.type === 'enum') {
    if (clashes.length) return clashed;
    if (!s.enumValues?.length) return unassessed('its enumeration has no values');
    if (!range) return unassessed(`raw type ${c.raw} on ${width} bits is not supported`);
    const values = s.enumValues.map((v) => v.value);
    const bad = values.filter((v) => v < range.min || v > range.max);
    return bad.length ? { status: 'fails', reasons: [`value ${bad.join(', ')} is outside ${show(range.min)} to ${show(range.max)}`] } : { status: 'fits', reasons: [] };
  }
  if (!range) return clashes.length ? clashed : unassessed(`raw type ${c.raw} on ${width} bits is not supported`);
  const reasons: string[] = [];
  const missing: string[] = [];
  if (s.min === undefined || s.max === undefined) missing.push('it has no numeric range');
  else {
    // A millionth of a count absorbs decimal scales such as 0.001 that binary cannot hold exactly.
    const slack = Math.abs(scale) * 1e-6;
    if (s.min < range.min - slack) reasons.push(`it needs ${show(s.min)}${unit} but the lowest it can hold is ${show(range.min)}${unit}`);
    if (s.max > range.max + slack) reasons.push(`it needs ${show(s.max)}${unit} but the highest it can hold is ${show(range.max)}${unit}`);
  }
  const required = s.resolution === undefined || s.resolution.trim() === '' ? NaN : Number(s.resolution);
  if (!(required > 0)) missing.push('it has no required resolution');
  else {
    const step = Math.max(range.step(s.min ?? 1), range.step(s.max ?? 1));
    if (step > required * (1 + 1e-9)) reasons.push(`it needs steps of ${show(required)}${unit} but each count is ${show(step)}${unit}`);
  }
  // The range comes first: codes often clash only because the range no longer fits.
  reasons.push(...clashes);
  if (reasons.length) return { status: 'fails', reasons };
  return missing.length ? { status: 'unassessed', reasons: missing } : { status: 'fits', reasons: [] };
}
