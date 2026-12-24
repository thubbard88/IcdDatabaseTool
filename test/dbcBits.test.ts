import { describe, expect, it } from 'vitest';
import { dbcBits, dbcPlace, emptyLayout, placeIn, sameBits, spansBytes, wireBits } from '../src/webview/lib/dbc/bits';
import { places } from './dbcFixture';

/** Which bit of the frame is set, as cantools encodes a value with only one bit. */
const only = (data: string) => { const bytes = data.match(/../g)!.map((x) => parseInt(x, 16)); const at = bytes.findIndex(Boolean); return at * 8 + Math.log2(bytes[at]); };

describe('where the bits of a value are', () => {
  it('is where cantools puts them, in both orders', () => {
    expect(places).toHaveLength(60);
    for (const [start, length, intel, data] of places) expect(dbcBits({ start, length, intel }), `${start}|${length}@${intel ? 1 : 0}`).toEqual(data.map(only));
  });

  it('survives the way into a layout and back to a DBC file', () => {
    for (const intel of [true, false]) {
      const l = emptyLayout(8, intel);
      for (let start = 0; start < 64; start++) for (let length = 1; length <= 64; length++) {
        const bits = dbcBits({ start, length, intel });
        if (bits.some((b) => b < 0 || b > 63)) continue;
        const at = placeIn(l, bits)!;
        expect(sameBits(wireBits(l, at.start, at.len), bits), `${start}|${length}`).toBe(true);
        expect(dbcPlace(bits, intel)).toEqual({ start, intel });
        // The other order has a place for it only inside one byte.
        expect(!!placeIn(emptyLayout(8, !intel), bits)).toBe(!spansBytes(bits));
      }
    }
  });

  it('is not known where the layout does not say it', () => {
    const { byteOrder: _order, bitNumbering: _numbering, ...bare } = emptyLayout(8, true);
    expect(wireBits(bare, 0, 16)).toBeUndefined();
    expect(wireBits(bare, 3, 2)).toBeUndefined();
    expect(wireBits(bare, 8, 8)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
    expect(wireBits({ ...bare, byteOrder: 'big', bitNumbering: 'lsb0' }, 4, 8)).toBeUndefined();
    expect(wireBits({ ...bare, byteOrder: 'big', unit: 'byte' }, 0, 16)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
