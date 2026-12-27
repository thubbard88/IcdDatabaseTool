import type { Layout } from '../../../core/model/types';
import { bitLayout } from '../../../core/protocols/read';
import type { DbcSignal } from './parse';

/**
 * Where the bits of a value are in a frame, from the least significant one up. Bit n is bit n % 8 of byte n / 8, and bit
 * 0 of a byte its least significant one. Both a layout and a DBC file come down to this, so it is what they are compared by.
 */

/** Counts from the most significant bit of each byte instead, or back. */
const flipped = (n: number) => n - (n % 8) + 7 - (n % 8);
const run = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

export const dbcBits = (s: Pick<DbcSignal, 'start' | 'length' | 'intel'>): number[] =>
  (s.intel ? run(s.start, s.length) : run(flipped(s.start), s.length).map(flipped).reverse());

/** The bits of a value that starts at a bit of the layout. Undefined when the layout does not settle it. */
export function wireBits(l: Layout, start: number, width: number): number[] | undefined {
  if (!Number.isInteger(start) || !Number.isInteger(width) || start < 0 || width <= 0) return undefined;
  const oneByte = Math.floor(start / 8) === Math.floor((start + width - 1) / 8);
  if (start % 8 === 0 && width % 8 === 0) {
    if (oneByte || l.byteOrder === 'little') return run(start, width);
    return l.byteOrder === 'big' ? run(0, width).map((i) => start + width - 8 - (i - (i % 8)) + (i % 8)) : undefined;
  }
  if (!l.bitNumbering || (!oneByte && (l.byteOrder === 'little') !== (l.bitNumbering === 'lsb0'))) return undefined;
  if (!oneByte && !l.byteOrder) return undefined;
  return l.bitNumbering === 'lsb0' ? run(start, width) : run(start, width).map(flipped).reverse();
}

export const sameBits = (a: number[] | undefined, b: number[] | undefined) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

/** The place in a layout, in its units, that stands for these bits. Undefined when it has none. */
export function placeIn(l: Layout, bits: number[]): { start: number; len: number } | undefined {
  const unit = l.unit === 'byte' ? 8 : 1;
  const start = Math.min(...bits.map((b) => (l.bitNumbering === 'msb0' ? flipped(b) : b)));
  if (start % unit || bits.length % unit || !sameBits(wireBits(l, start, bits.length), bits)) return undefined;
  return { start: start / unit, len: bits.length / unit };
}

/** How a DBC file writes these bits. A value inside one byte is the same in both orders. Undefined when it is in neither. */
export function dbcPlace(bits: number[], preferIntel: boolean): { start: number; intel: boolean } | undefined {
  const at = (intel: boolean) => ({ start: intel ? bits[0] : bits[bits.length - 1], length: bits.length, intel });
  const fits = [preferIntel, !preferIntel].map(at).find((x) => sameBits(dbcBits(x), bits));
  return fits && { start: fits.start, intel: fits.intel };
}

export const spansBytes = (bits: number[]) => bits.some((b) => Math.floor(b / 8) !== Math.floor(bits[0] / 8));

export const emptyLayout = (bytes: number, intel: boolean): Layout => (intel ? bitLayout(bytes)
  : { ...bitLayout(bytes), byteOrder: 'big', bitNumbering: 'msb0', reversed: false, colLeft: 'bit 0', colRight: 'bit 7', tickNote: 'One row per byte, thin lines between bits. Bit 0 is the most significant one.' });
