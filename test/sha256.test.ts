import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { canonical, canonicalPieces, checksum, ownSha256, sha256, sumLater, sumLaterWith, sumWith, type Bytes, type Written } from '../src/core/sha256';
import { browserSum } from '../src/webview/lib/browserSum';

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

it('gives the same text in pieces, and the browser the same sum of them, also when most pieces are those of the text before', async () => {
  const record = (i: number, name = `é ${i} 🛩`) => ({ id: `R${i}`, name, none: undefined, nested: { b: [i, undefined], a: null } });
  const many = (n: number) => Array.from({ length: n }, (_, i) => record(i));
  const base = { signals: many(1000), messages: many(256), realizations: many(257), roles: { b: { x: 'P' }, a: {} }, empty: [], none: undefined, holes: [...many(300), undefined] };
  const next = { ...base, signals: base.signals.map((x, i) => (i === 700 ? record(i, 'half \ud83d') : x)) };
  const less = { ...next, signals: next.signals.slice(1), messages: [...next.messages, record(9)] };
  const [written, lists, known]: [Written, WeakMap<object, string[]>, Bytes] = [new WeakMap(), new WeakMap(), new Map()];
  let last: string[] = [];
  for (const d of [base, next, less, base, {}]) {
    const pieces = canonicalPieces(d, written, lists);
    expect(pieces.join('')).toBe(canonical(d));
    expect(await browserSum!(pieces, known)).toBe(checksum(d));
    // No more is held than what the last text was made of.
    expect(known.size).toBe(new Set(pieces).size);
    if (d === next) expect(pieces.filter((x, i) => x !== last[i])).toHaveLength(1);
    last = pieces;
  }
});

it('has no sum by the browser where that does not offer one, and then nobody waits for it', async () => {
  vi.resetModules();
  vi.stubGlobal('crypto', {});
  try {
    const page = await import('../src/webview/lib/browserSum');
    expect(page.browserSum).toBeUndefined();
    sumLaterWith(page.browserSum);
    expect(sumLater(['a'], new Map())).toBeUndefined();
  } finally { vi.unstubAllGlobals(); vi.resetModules(); }
});

it('gives the same sum for a text longer than any design', async () => {
  const piece = 'é🛩'.repeat(2_000_000);
  const pieces = [piece, 'x', piece, piece, ''];
  expect(await browserSum!(pieces)).toBe(of(pieces.join('')));
}, 30_000);
