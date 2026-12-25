import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { canonical, checksum, ownSha256, sha256, sumWith, type Written } from '../src/webview/lib/sha256';

const of = (x: string | Uint8Array) => createHash('sha256').update(x).digest('hex');
afterEach(() => sumWith(undefined));

it.each([['its own', undefined], ["the extension's, by Node", of]])('gives the same sums, whichever does them: %s', (_name, faster) => {
  sumWith(faster);
  for (let n = 0; n < 200; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 167 + n * 31) & 255);
    expect(sha256(bytes), `${n} bytes`).toBe(of(bytes));
  }
  for (const text of ['', 'abc', 'Geschwindigkeit in m/s² · 速度 · 🛩', 'half a pair \ud83d', '\udee9 the other half', 'x'.repeat(3_000_000) + 'é']) {
    expect(sha256(text)).toBe(of(text));
    expect(sha256(text)).toBe(ownSha256(text));
  }
});

it('gives the same text for a design when the texts of records it shares with an earlier one are used again', () => {
  const written: Written = new WeakMap();
  const kept = { b: 1, a: [1, undefined, { z: undefined, y: null }] };
  const one = { signals: [kept, { id: 'x' }], roles: { r: { P: ['a'] }, q: kept }, label: 'l', none: undefined };
  const two = { ...one, signals: [{ id: 'new' }, kept], roles: { ...one.roles, r: { P: ['b'] } } };
  for (const d of [one, two, one]) {
    expect(canonical(d, written)).toBe(canonical(d));
    expect(checksum(d, written)).toBe(checksum(d));
  }
  expect(canonical(one)).toBe('{"label":"l","roles":{"q":{"a":[1,null,{"y":null}],"b":1},"r":{"P":["a"]}},"signals":[{"a":[1,null,{"y":null}],"b":1},{"id":"x"}]}');
});
