import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Signal } from './model/types';
import { byteOrderOf, orderDetail } from './byteOrder';
import { assess, coarseStep, codeSpan, layoutBits, rangeOfCodes, representable } from './encoding';
import { ownWords, type Needed } from './expected/limits';
import { codeEntries, placeOf } from './frames';
import { position } from './layout';
import { ownConvention, payloadRule, valueOf } from './protocols';

/** The words and numbers shown for a field in the frame table and inspector. Undefined means the data does not say. */

/** One part of a frame. */
export type FrameItem =
  | { key: string; kind: 'signal' | 'protocol'; field: LayoutField; start: number; len: number }
  | { key: string; kind: 'spare'; start: number; len: number }
  /** Carried by the frame, but given no position in its layout. */
  | { key: string; kind: 'unplaced'; signalId: string };

const num = (n: number) => Number(n.toPrecision(9)).toLocaleString('en-US', { maximumFractionDigits: 9 }).replace('-', '−');
const withUnit = (n: number, unit = '') => `${num(n)}${unit ? ' ' + unit : ''}`;
const isFloat = (c: CodeField) => c.raw === 'float' || c.raw === 'double';
/** A Boolean or a list of values has no scale. Protocol fields have no signal, so their struct type is what says. */
const isNumber = (c: CodeField, s: Signal | undefined) => (s ? s.type === 'float' || s.type === 'uint' : c.value !== 'bool');

export function signedness(c: CodeField | undefined): string | undefined {
  if (!c) return undefined;
  if (c.value === 'bool') return 'Not applicable';
  if (isFloat(c)) return 'Signed, floating point';
  return /^u/.test(c.raw) ? 'Unsigned' : /^i/.test(c.raw) ? 'Signed' : undefined;
}

/** "0.25 °C/count" */
export function scaleText(c: CodeField | undefined, s: Signal | undefined): string | undefined {
  if (s?.type === 'bool') return 'Boolean';
  if (s?.type === 'enum') return 'Enumeration';
  if (!c) return undefined;
  if (!isNumber(c, s)) return 'Boolean';
  if (!s && c.scale === undefined) return 'None';
  if (isFloat(c) && c.scale === undefined) return 'Not scaled';
  const unit = s?.unit ?? c.unit;
  return `${num(c.scale ?? 1)}${unit ? ' ' + unit : ''}/count`;
}

export function offsetText(c: CodeField | undefined, s: Signal | undefined): string | undefined {
  if (s?.type === 'bool' || s?.type === 'enum') return 'None';
  if (!c) return undefined;
  if (!s && c.offset === undefined) return 'None';
  return isNumber(c, s) ? withUnit(c.offset ?? 0, s?.unit ?? c.unit) : 'None';
}

export const rateText = (s: Signal | undefined): string | undefined => (s?.onChange ? 'On change' : s?.rateHz !== undefined ? `${s.rateHz} Hz` : undefined);

export function rangeText(s: Signal): string | undefined {
  const text = s.range ?? (s.min !== undefined && s.max !== undefined ? `${num(s.min)} to ${num(s.max)}` : undefined);
  return text && text + (s.unit ? ' ' + s.unit : '');
}

/** The code entry for one signal in an item, or a protocol field's own entry. */
export function entryOf(layout: Layout | undefined, item: FrameItem, signalId: string | undefined): CodeField | undefined {
  if (item.kind === 'spare' || item.kind === 'unplaced') return undefined;
  return signalId ? placeOf(layout && { ...layout, fields: [item.field] }, signalId)?.code : codeEntries(item.field)[0];
}

export interface Encoding {
  rawType?: string;
  signedness?: string;
  scale?: string;
  offset?: string;
  /** Bits read by the software, when they are not simply the field's own. */
  bits?: string;
  /** Byte order, for a value that spans bytes. Its text is undefined when none is recorded. */
  order?: { text?: string };
  /** Raw counts that stand for no value. */
  codes?: string;
  /** Values the encoding can hold. */
  holds?: string;
  fit?: { status: 'fits' | 'fails' | 'unassessed'; text: string };
}

export function encodingOf(layout: Layout, item: Extract<FrameItem, { field: unknown }>, s: Signal | undefined, bus: Bus | undefined, /** What the receivers of the frame need of it, as Checks judges it. */ needs?: Needed): Encoding {
  const c = entryOf(layout, item, s?.id);
  const span = c && codeSpan(layout, item.field, c);
  const own = codeSpan(layout, item.field, { name: '', value: '', raw: '' });
  const range = c && span && isNumber(c, s) && !isFloat(c) ? representable(c, span.width) : undefined;
  const unit = s?.unit ?? c?.unit;
  const got = s && assess(needs?.signal ?? s, layout, item.field, c);
  const coarse = got && coarseStep(got);
  return {
    rawType: c?.raw,
    signedness: signedness(c),
    scale: scaleText(c, s),
    offset: offsetText(c, s),
    bits: span && (span.start !== own.start || span.width !== own.width)
      ? position({ ...layout, unit: 'bit', origin: layout.unit === 'bit' ? layout.origin : 0 }, { start: span.start, len: span.width }) : undefined,
    order: orderDetail(byteOrderOf(bus, layout, item.field, c)),
    codes: c && [...(c.invalid?.length ? [`${c.invalid.join(', ')} invalid`] : []), ...(c.reserved?.length ? [`${c.reserved.map(rangeOfCodes).join(', ')} reserved`] : [])].join('; ') || undefined,
    holds: range && `${num(range.min)} to ${withUnit(range.max, unit)}`,
    fit: got && {
      status: got.status,
      text: coarse ? `Steps of ${coarse.step}; required is ${coarse.required}${needs?.stepBy.length ? `, a step ${ownWords(needs.stepBy)}` : ''}` : got.status === 'fits' ? 'Fits the range and resolution' : `${got.status === 'fails' ? 'Does not fit' : 'Not checked'}: ${got.reasons.join('; ')}`,
    },
  };
}

/** Numbers an enumeration's field can carry that its list of values leaves out. */
export function unlistedValues(s: Signal, bits: number): number[] {
  if (!s.enumValues?.length || !Number.isInteger(bits) || bits < 1 || bits > 8) return [];
  const known = new Set(s.enumValues.map((v) => v.value));
  return Array.from({ length: 2 ** bits }, (_, i) => i).filter((v) => !known.has(v));
}

/** How positions in this frame are counted. Byte order is stated only where it is recorded. */
export function conventionText(bus: Bus | undefined, l: Layout | undefined): string | undefined {
  if (!l) return undefined;
  const own = ownConvention(bus, l);
  if (own) return own;
  if (l.unit === 'byte' || !l.byteOrder) return `${l.unit === 'byte' ? 'Bytes' : 'Bits'} counted from ${l.origin}. Byte order: ${l.byteOrder ? `${l.byteOrder}-endian` : 'Unknown'}`;
  const name = l.byteOrder === 'big' ? 'Big-endian' : l.bitNumbering === 'lsb0' ? 'Intel byte order' : 'Little-endian';
  return `${name}, ${l.bitNumbering ? `bit ${l.origin} is the ${l.bitNumbering === 'lsb0' ? 'lowest' : 'highest'} bit of byte 0` : `bits counted from ${l.origin}. Which end of a byte they start at: Unknown`}`;
}

export function payloadText(p: Project, busName: string, f: Frame): string | undefined {
  if (f.payloadBytes !== undefined) return `${f.payloadBytes} ${f.payloadBytes === 1 ? 'byte' : 'bytes'}`;
  const bus = p.buses.find((b) => b.name === busName);
  return bus && valueOf(payloadRule(bus.protocol))?.fixed?.text;
}

/** Payload the layout says nothing about, in bits. */
export const undescribedBits = (f: Frame): number => (f.layout && f.payloadBytes !== undefined ? Math.max(0, f.payloadBytes * 8 - layoutBits(f.layout)) : 0);
