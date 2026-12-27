import type { CodeField, LayoutField } from '../../core/model/types';

/**
 * ARINC 429 BNR words: two's complement, sign in bit 29, most significant data
 * bit in bit 28. A short value leaves its unused low bits as pad, so a receiver
 * that reads the whole field from bit 11 still gets the right value.
 */

/** Data bits in a word, 11 to 28. The sign has its own. */
export const BNR_DATA_BITS = 18;
/** Counted from zero, as layouts are: bit 11 and bit 29. */
const DATA_START = 10;
const SIGN_AT = 28;

const PAD_COLOR = '#b8c0cc';
const SIGN_COLOR = '#c9b79c';

export interface BnrSize {
  dataBits: number;
  /** Engineering value of one count. Full scale is this times 2 to the power of `dataBits`. */
  scale?: number;
  /** Data bits the resolution asks for. More than `BNR_DATA_BITS` when the scale had to be made coarser. */
  neededBits: number;
}

/** Fewest data bits that hold the range. Below zero a power of two is reached exactly; above, one count short of it. */
function dataBitsFor(min: number, max: number, scale: number): number {
  // Absorbs decimal scales such as 0.001 that binary cannot hold exactly.
  const slack = 1e-7;
  let n = 1;
  while (max / scale > 2 ** n - 1 + slack || -min / scale > 2 ** n + slack) n += 1;
  return n;
}

/** Sizes a value at its resolution. When that takes too many bits the range is kept and the count is doubled until it fits. */
export function sizeBnr(min: number, max: number, resolution: number): BnrSize {
  const neededBits = dataBitsFor(min, max, resolution);
  let scale = resolution;
  let dataBits = neededBits;
  while (dataBits > BNR_DATA_BITS) {
    scale *= 2;
    dataBits = dataBitsFor(min, max, scale);
  }
  return { dataBits, scale, neededBits };
}

/** The pad, value and sign fields of a word. The value's code entry reads the sign with the data, as one signed number. */
export function bnrFields(value: Pick<LayoutField, 'tag' | 'name' | 'color' | 'signalId'>, code: CodeField, size: BnrSize, unit: string | undefined, negative: boolean): LayoutField[] {
  const { dataBits, scale } = size;
  const start = SIGN_AT - dataBits;
  const bits = (from: number, to: number) => (from === to ? `bit ${from}` : `bits ${from}–${to}`);
  const { offset: _none, scale: _old, ...entry } = code;
  const fields: LayoutField[] = [{
    ...value, start, len: dataBits,
    detail: [bits(start + 1, SIGN_AT), 'BNR', scale === undefined ? 'scale not set' : `${scale}${unit ? ' ' + unit : ''}/LSB`, 'sign in bit 29'].join(' · '),
    // The scale is written even when it is 1, so that nothing downstream takes it for missing.
    code: { ...entry, value: 'float', raw: 'i32', ...(scale === undefined ? {} : { scale }), bitLength: dataBits + 1 },
  }, {
    tag: 'SGN', name: 'Sign', start: SIGN_AT, len: 1, color: SIGN_COLOR,
    detail: negative ? "bit 29 · 1 = negative, two's complement" : 'bit 29 · always 0 (positive)',
  }];
  if (start > DATA_START) fields.unshift({ tag: 'PAD', name: 'Pad', start: DATA_START, len: start - DATA_START, color: PAD_COLOR, detail: `${bits(DATA_START + 1, start)} · not used, always 0` });
  return fields;
}
