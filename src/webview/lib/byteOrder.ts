import type { Bus, Layout } from '../../core/model/types';
import { byteOrderOf, codeEntries, type ByteOrder } from './onWire';
import { list } from './routing';
import type { Implementation } from './signalCatalogue';

export { byteOrderOf, type ByteOrder };

/**
 * The byte order of a value that spans bytes, in the words each view needs.
 * Only what the layout records is stated: nothing here fills in a usual order
 * for a bus.
 */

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
