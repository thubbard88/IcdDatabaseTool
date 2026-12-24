import type { Bus, CodeField, Layout, LayoutField } from '../model/types';
import { codeSpan } from './encoding';
import { codeEntries } from './frames';
import { list } from './routing';
import type { Implementation } from './signalCatalogue';

/**
 * The byte order of a value that spans bytes, in the words each view needs.
 * Only what the layout records is stated: nothing here fills in a usual order
 * for a bus.
 */

type Recorded = Pick<Layout, 'byteOrder' | 'bitNumbering'>;

/** Intel order: bit 0 is the least significant bit of the first byte. */
export const INTEL: Required<Recorded> = { byteOrder: 'little', bitNumbering: 'lsb0' };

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
  if (bus?.protocol === 'ARINC 429') return undefined;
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

/** For the field inspector. `text` is undefined when no order is recorded. */
export function orderDetail(o: ByteOrder | undefined): { text?: string } | undefined {
  if (!o) return undefined;
  if (o.state !== 'known') return { 'no-order': {}, 'no-numbering': { text: 'Recorded, but not how bits are numbered in a byte' }, conflict: { text: 'Not settled: it does not agree with how bits are numbered' } }[o.state];
  const [name, first] = o.order === 'little' ? ['Little-endian', 'least'] : ['Big-endian', 'most'];
  return { text: `${name}, ${first} significant byte first${o.numbering ? `. Bit ${o.firstBit} is the ${o.numbering === 'lsb0' ? 'lowest' : 'highest'} bit of the first byte` : ''}` };
}

/** For the comment beside a field in a generated header. Empty when there is nothing to state. */
export function orderComment(o: ByteOrder | undefined): string {
  if (!o) return '';
  if (o.state === 'no-order') return 'byte order not recorded';
  if (o.state !== 'known') return 'byte order not settled';
  return `${o.order}-endian${o.numbering ? `, bit ${o.firstBit} ${o.numbering === 'lsb0' ? 'lowest' : 'highest'} in first byte` : ''}`;
}

/** For the position requirement, to follow the name of the frame. Holds a [TBD] when the order is not settled. */
export function orderClause({ bus, layout, field, code }: Pick<Implementation, 'bus' | 'layout' | 'field' | 'code'>): string {
  const o = layout && field && byteOrderOf(bus, layout, field, code);
  if (!o) return '';
  if (o.state !== 'known') return ', in byte order [TBD]';
  const end = o.order === 'little' ? 'least' : 'most';
  return `, ${end} significant byte first (${o.order}-endian)${o.numbering ? ` with bit ${o.firstBit} the ${end} significant bit of the first byte` : ''}`;
}

const GAPS: [Exclude<ByteOrder['state'], 'known'>, (names: string) => string][] = [
  ['no-order', (x) => `No byte order is recorded for ${x}, so how the bytes are sent is not settled.`],
  ['no-numbering', (x) => `How bits are numbered in a byte is not recorded for ${x}.`],
  ['conflict', (x) => `The byte order does not agree with how bits are numbered, so the place of ${x} is not settled.`],
];

/** What a layout leaves open about its byte order, naming the fields it matters to. */
export function orderGaps(bus: Bus | undefined, l: Layout): string[] {
  const states = l.fields.map((f) => {
    const entries = codeEntries(f);
    return { name: f.name, open: (entries.length ? entries : [undefined]).map((c) => byteOrderOf(bus, l, f, c)?.state) };
  });
  return GAPS.flatMap(([state, text]) => {
    const names = states.filter((x) => x.open.includes(state)).map((x) => x.name);
    return names.length ? [text(list(names))] : [];
  });
}
