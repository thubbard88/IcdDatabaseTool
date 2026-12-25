import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { sha256 } from '../src/webview/lib/sha256';

it('gives the same sum as Node for every length around the ends of a block, and for text outside ASCII', () => {
  const of = (x: string | Uint8Array) => createHash('sha256').update(x).digest('hex');
  for (let n = 0; n < 200; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 167 + n * 31) & 255);
    expect(sha256(bytes), `${n} bytes`).toBe(of(bytes));
  }
  for (const text of ['', 'abc', 'Geschwindigkeit in m/s² · 速度 · 🛩']) expect(sha256(text)).toBe(of(text));
});
