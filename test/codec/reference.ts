import type { CodeField, Frame, Project } from '../../src/webview/model/types';

/**
 * The bytes of a frame, worked out from the stored layout as docs/data-format.md describes it. It shares nothing with
 * the generator or with lib/encoding.ts: bits are characters in a text, highest first, and a value is written into it.
 */

export const roundOff = (x: number) => (x < 0 ? -Math.floor(-x + 0.5) : Math.floor(x + 0.5));

const digits = (n: bigint, len: number) => (n < 0n ? n + (1n << BigInt(len)) : n).toString(2).padStart(len, '0');
const replace = (text: string, at: number, part: string) => text.slice(0, at) + part + text.slice(at + part.length);

/** The count of each entry, by its name. A raw float is given by its bits. */
export function referenceBytes(p: Project, frame: Frame, counts: Record<string, bigint>): number[] {
  const l = frame.layout!;
  const size = l.unit === 'byte' ? 8 : 1;
  const entries = l.fields.flatMap((f) => (f.code === undefined ? [] : [f.code].flat()).map((c: CodeField) => ({ c, start: c.startBit ?? f.start * size, len: c.bitLength ?? f.len * size })));
  const bus = p.buses.find((b) => p.realizations.some((r) => r.bus === b.name && r.frames.some((f) => f.id === frame.id)))!;

  if (bus.protocol === 'ARINC 429') {
    // Bit 32 on the left, bit 1 on the right. The first digit of the label is sent first, so it is on the right.
    let word = '0'.repeat(32);
    for (const { c, start, len } of entries) word = replace(word, 32 - start - len, digits(counts[c.name], len));
    word = replace(word, 24, [...parseInt(frame.address!, 8).toString(2).padStart(8, '0')].reverse().join(''));
    const ones = word.replace(/0/g, '').length;
    const odd = bus.settings.find(([k]) => k === 'Parity')![1] === 'Odd';
    word = replace(word, 0, (ones % 2 === 1) === odd ? '0' : '1');
    return [24, 16, 8, 0].map((at) => parseInt(word.slice(at, at + 8), 2));
  }

  let bytes = Array.from({ length: frame.payloadBytes! }, () => '0'.repeat(8));
  for (const { c, start, len } of entries) {
    const whole = start % 8 === 0 && len % 8 === 0;
    const crosses = (start % 8) + len > 8;
    // The bytes side by side in the order that makes the value one run, then its place in that run.
    const little = crosses ? l.byteOrder === 'little' : l.bitNumbering !== 'msb0';
    const line = (little ? [...bytes].reverse() : bytes).join('');
    const at = !little ? start : line.length - start - len;
    if (!whole && !l.bitNumbering) throw new Error('not settled');
    const cut = replace(line, at, digits(counts[c.name], len)).match(/.{8}/g)!;
    bytes = little ? cut.reverse() : cut;
  }
  return bytes.map((b) => parseInt(b, 2));
}
