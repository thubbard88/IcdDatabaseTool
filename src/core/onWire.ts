import type { Bus, CodeField, CodeRange, Frame, Layout, LayoutField, Signal } from './model/types';
import { addressWords, frameId, scheduleRule, valueOf, wholeWords, type ScheduleId } from './protocols';

/** Where a frame and a signal are on the wire, as one frame alone says it. It needs nothing of the project, so whatever finds out who can read what can stand on it. */

export const UNIT: Record<Layout['unit'], number> = { bit: 1, byte: 8 };
/** Also a type that is not chosen yet, so that a form shows the boxes of a number until a person says otherwise. */
export const isNumeric = (t: Signal['type'] | '') => t !== 'bool' && t !== 'enum';

export const layoutSignals = (l: Layout | undefined): string[] =>
  [...new Set(l?.fields.flatMap((f) => [f.signalId, ...codeEntries(f).map((c) => c.signalId)].filter((x): x is string => !!x)) ?? [])];

export const codeEntries = (f: LayoutField): CodeField[] => (f.code === undefined ? [] : Array.isArray(f.code) ? f.code : [f.code]);

/** Where one signal sits in a layout, and its entry in generated code. */
export function placeOf(l: Layout | undefined, signalId: string): { field: LayoutField; code?: CodeField } | undefined {
  for (const field of l?.fields ?? []) {
    const entries = codeEntries(field);
    const own = entries.find((c) => c.signalId === signalId);
    if (own) return { field, code: own };
    if (field.signalId === signalId) return { field, code: entries.find((c) => c.signalId === undefined) };
  }
  return undefined;
}

/** What to call a frame: its ARINC 429 label, or its short name. Undefined when it has none, or the label is in doubt. */
export const frameLabel = (bus: Bus | undefined, f: Frame): string | undefined => frameId(bus, f).name;

/** "label 206", "Frame 2", or "" for an only frame with no name. */
export function frameName(bus: Bus | undefined, f: Frame): string {
  const label = frameLabel(bus, f);
  const words = addressWords(bus);
  return label ? (words.isName ? `${words.noun} ${label}` : label) : '';
}

/** The address as text. An A429 label is its own address, written as a C octal literal: 0206. */
export const frameAddress = (bus: Bus | undefined, f: Frame): string | undefined => frameId(bus, f).text;

/** A frame as the word schedule of its bus reads it. Nothing for a protocol that lists no words. */
export const wordOn = (bus: Bus, f: Frame): ScheduleId | undefined => valueOf(scheduleRule(bus.protocol))?.idOf(f);

/** Bits a code entry reads, from zero. */
export const codeSpan = (l: Layout, f: LayoutField, c: CodeField) => ({ start: c.startBit ?? f.start * UNIT[l.unit], width: c.bitLength ?? f.len * UNIT[l.unit] });

export const rangeOfCodes = (r: CodeRange) => (r.from === r.to ? String(r.from) : `${r.from} to ${r.to}`);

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

export type ByteOrder =
  | { state: 'known'; order: 'little' | 'big'; /** Set when the place also depends on it. */ numbering?: 'lsb0' | 'msb0'; firstBit: number }
  /** No order; an order but not how bits are numbered; or two that contradict each other. */
  | { state: 'no-order' | 'no-numbering' | 'conflict' };

/**
 * Undefined when there is nothing to state: the value is inside one byte, or
 * the bus sends whole words, as ARINC 429 does.
 *
 * A value that fills whole bytes needs only their order. Any other also needs
 * to know which end of a byte bit 0 is at. Its bits then run on from one byte
 * to the next only if both go the same way: little-endian from the least
 * significant bit, or big-endian from the most significant.
 */
export function byteOrderOf(bus: Bus | undefined, l: Layout, f: LayoutField, c?: CodeField): ByteOrder | undefined {
  if (wholeWords(bus)) return undefined;
  const { start, width } = codeSpan(l, f, c ?? { name: '', value: '', raw: '' });
  // Bounds that make no sense are reported by their own rule.
  if (!Number.isInteger(start) || !Number.isInteger(width) || width <= 0) return undefined;
  if (Math.floor(start / 8) === Math.floor((start + width - 1) / 8)) return undefined;
  if (!l.byteOrder) return { state: 'no-order' };
  if (start % 8 === 0 && width % 8 === 0) return { state: 'known', order: l.byteOrder, firstBit: l.origin };
  if (!l.bitNumbering) return { state: 'no-numbering' };
  if ((l.byteOrder === 'little') !== (l.bitNumbering === 'lsb0')) return { state: 'conflict' };
  return { state: 'known', order: l.byteOrder, numbering: l.bitNumbering, firstBit: l.origin };
}
