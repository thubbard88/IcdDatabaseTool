import { describe, expect, it } from 'vitest';
import { BNR_DATA_BITS, sizeBnr } from '../src/webview/lib/bnr';
import { assess, validCounts } from '../src/webview/lib/encoding';
import type { CodeField, Layout, LayoutField, Signal } from '../src/webview/model/types';
import { random } from './reference/random';
import { quantizationError } from './reference/signals';
import { bnrResolution, fromTwosComplement, twosComplement } from './reference/words';

/** Values in words against an independent reference (#180). See docs/analysis.md. */

/** Sends a value as the nearest count of `bits` bits, and reads it back. Undefined where the count does not fit. */
function through(value: number, scale: number, offset: number, bits: number, signed: boolean): number | undefined {
  const count = BigInt(Math.round((value - offset) / scale));
  if (!signed) return count >= 0n && count < 1n << BigInt(bits) ? Number(count) * scale + offset : undefined;
  try { return Number(fromTwosComplement(twosComplement(count, bits))) * scale + offset; } catch { return undefined; }
}

describe('ARINC 429 BNR words', () => {
  it('hold the whole range to half a count, in no more bits than they need', () => {
    const r = random(21);
    for (let i = 0; i < 2000; i++) {
      const resolution = r.pick([1, 0.5, 0.25, 0.0625, 0.1, 0.001]);
      const max = r.whole(1, 200_000) * resolution;
      const min = r.pick([0, -max, -r.whole(1, 200_000) * resolution]);
      const { dataBits, scale } = sizeBnr(min, max, resolution);
      expect(dataBits).toBeLessThanOrEqual(BNR_DATA_BITS);
      for (const v of [min, max, 0, min + (max - min) * r.next()]) {
        const back = through(v, scale!, 0, dataBits + 1, true);
        expect(back, `${v} in ${dataBits} bits of ${scale}`).toBeDefined();
        expect(Math.abs(back! - v)).toBeLessThanOrEqual(quantizationError(scale!) + 1e-6 * scale!);
      }
      if (dataBits > 1) expect([min, max].some((v) => through(v, scale!, 0, dataBits, true) === undefined), `${min} to ${max} in ${dataBits}`).toBe(true);
    }
  });
  it('have the published resolution: a range of 512 in 13 bits is 0.0625 a count', () => {
    expect(bnrResolution(512, 13)).toBe(0.0625);
    expect(sizeBnr(-512, 512 - 0.0625, 0.0625)).toMatchObject({ dataBits: 13, scale: 0.0625 });
    // Exactly 512 is one count too many.
    expect(sizeBnr(-512, 512, 0.0625).dataBits).toBe(14);
  });
});

describe('scale and offset', () => {
  const layout = { unit: 'bit', total: 64, origin: 0, fields: [] } as unknown as Layout;
  it('an encoding that fits brings every value of the range back within half a count, and one that does not loses an end or the resolution', () => {
    const r = random(22);
    const seen = { fits: 0, fails: 0 };
    for (let i = 0; i < 4000; i++) {
      const signed = r.next() < 0.5;
      const bits = r.whole(2, 16);
      const scale = r.pick([1, 0.5, 0.1, 0.001, -0.25, -0.1]);
      const offset = r.pick([0, 0, 10, -37.5]);
      // Ends near those of the encoding, a count or half a count to either side.
      const [lo, hi] = signed ? [-(2 ** (bits - 1)), 2 ** (bits - 1) - 1] : [0, 2 ** bits - 1];
      const ends = [lo, hi].map((n) => (n + r.pick([-1, -0.5, 0, 0, 0, 0.5, 1])) * scale + offset).sort((a, b) => a - b);
      const resolution = Math.abs(scale) * r.pick([0.5, 1, 1, 2]);
      const s = { id: 'S', name: 'S', type: 'float', min: ends[0], max: ends[1], resolution: String(resolution) } as Signal;
      const f = { tag: 'S', name: 'S', start: 0, len: bits } as LayoutField;
      const c = { name: 's', raw: signed ? 'i32' : 'u32', scale, offset } as CodeField;
      const { status } = assess(s, layout, f, c);
      seen[status as 'fits'] += 1;
      const inside = (v: number) => { const n = (v - offset) / scale; return n >= lo - 1e-6 && n <= hi + 1e-6; };
      expect(status, JSON.stringify([s, c, bits])).toBe(ends.every(inside) && Math.abs(scale) <= resolution * (1 + 1e-9) ? 'fits' : 'fails');
      if (status !== 'fits') continue;
      const counts = validCounts(s, c)!;
      for (const v of [...ends, ends[0] + (ends[1] - ends[0]) * r.next()]) {
        const back = through(v, scale, offset, bits, signed);
        expect(back, `${v}`).toBeDefined();
        expect(Math.abs(back! - v)).toBeLessThanOrEqual(quantizationError(Math.abs(scale)) + 1e-6 * Math.abs(scale));
        const n = Math.round((v - offset) / scale);
        expect(n >= counts.from && n <= counts.to).toBe(true);
      }
    }
    expect(Math.min(seen.fits, seen.fails)).toBeGreaterThan(200);
  });
  it('is not judged while the range or the resolution is missing', () => {
    const f = { tag: 'S', name: 'S', start: 0, len: 16 } as LayoutField;
    const c = { name: 's', raw: 'i16', scale: 1 } as CodeField;
    const s = { id: 'S', name: 'S', type: 'float', min: 0, max: 10, resolution: '1' } as Signal;
    expect(assess(s, layout, f, c).status).toBe('fits');
    for (const gap of [{ min: undefined }, { max: undefined }, { resolution: undefined }, { resolution: '' }]) expect(assess({ ...s, ...gap } as Signal, layout, f, c).status).toBe('unassessed');
    expect(assess(s, layout, f, undefined).status).toBe('unassessed');
  });
});
