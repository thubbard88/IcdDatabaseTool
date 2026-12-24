import { codeSpan } from '../src/webview/lib/encoding';
import type { CodeField, Frame, LayoutField } from '../src/webview/model/types';

/** An ARINC 429 word carrying `value`, written as the layout and its code entry say. Pad and SDI are 0, SSM is 11. */
export function encodeWord(frame: Frame, field: LayoutField, value: number): number {
  const code = field.code as CodeField;
  const { start, width } = codeSpan(frame.layout!, field, code);
  const raw = Math.round((value - (code.offset ?? 0)) / (code.scale ?? 1));
  const mask = 2 ** width - 1;
  // Label bits are sent in reverse order, which no decoder of the data looks at.
  let word = (parseInt(frame.label!, 8) | ((raw & mask) << start) | (0b11 << 29)) >>> 0;
  let ones = 0;
  for (let i = 0; i < 31; i++) ones += (word >>> i) & 1;
  if (ones % 2 === 0) word = (word | (1 << 31)) >>> 0;
  return word;
}

/** What any BNR receiver does, knowing only the full scale: bit 29 is minus full scale, bit 28 is half of it, and so on down to bit 11. */
export function decodeBnr(word: number, fullScale: number): number {
  let value = (word >>> 28) & 1 ? -fullScale : 0;
  for (let bit = 28, weight = fullScale / 2; bit >= 11; bit--, weight /= 2) if ((word >>> (bit - 1)) & 1) value += weight;
  return value;
}
