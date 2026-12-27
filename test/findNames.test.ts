// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { finder, tokensIn } from '../src/core/stored/findNames';
import { markText, named, pairsOf, shared, stored, unmarkText, type Names } from '../src/core/stored/names';
import { sampleProject } from '../src/webview/model/sample';

/* Issue #405: names and IDs are found in a text in a time that goes with its length, and what is found is what these patterns say. */

const TOKEN = /\{(\{*)(ICD-(?:DEV|BUS)-\d+|id:[^{}]+)\}/g;
const quoted = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordsOf = (names: string[]) => new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${[...names].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)).map(quoted).join('|')})(?![\\p{L}\\p{N}_-])`, 'gu');

/** The same numbers in each run. */
function dice(seed: number) {
  let x = seed;
  const roll = (n: number) => { x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff; return Math.floor((x / 0x80000000) * n); };
  const of = <T,>(xs: readonly T[]): T => xs[roll(xs.length)];
  return { roll, of, text: (parts: readonly string[], most: number) => Array.from({ length: roll(most + 1) }, () => of(parts)).join('') };
}
const RUNS = 5_000;

describe('what is found in a text', () => {
  it('is the same IDs in braces as by the pattern, on many random texts', () => {
    const { text } = dice(1);
    const PARTS = ['{', '{', '{{', '}', '}', 'ICD-DEV-', 'ICD-BUS-', 'ICD-DEV-0001', '{ICD-BUS-0002}', 'icd-dev-1', 'id:', 'id:', 'id', ':', '0', '17', '٣', 'A', ' ', '\n', '-', '😀', '\ud83d', '\ude00'];
    let found = 0;
    for (let i = 0; i < RUNS; i++) {
      const t = text(PARTS, 14);
      const by = [...t.matchAll(TOKEN)].map((m) => ({ at: m.index, end: m.index + m[0].length, doubled: m[1] !== '', ref: m[2] }));
      found += by.length;
      expect(tokensIn(t), JSON.stringify(t)).toEqual(by);
    }
    expect(found).toBeGreaterThan(RUNS / 10);
  });

  it('is the same whole names as by the pattern, on many random names and texts', () => {
    const { text, of } = dice(2);
    const PARTS = ['A', 'B', 'AB', '1', 'é', 'ß', '名', '٣', '𝐀', '😀', '\ud83d', '\ude00', '\ud835', '_', '-', ' ', ' ', '.', '..', '(', ')', '[', '\\', '$&', '{', '}', '|', '\n', '\u0301'];
    let found = 0;
    for (let i = 0; i < RUNS; i++) {
      const names = Array.from({ length: 1 + (i % 7) }, () => text(PARTS, 4)).filter(Boolean);
      if (!names.length) continue;
      const t = Array.from({ length: i % 9 }, () => (i % 2 ? of(names) : '') + of(PARTS)).join('');
      const by = (x: string) => { found++; return `<${x}>`; };
      expect(finder(names)(t, by), JSON.stringify([names, t])).toBe(t.replace(wordsOf(names), (x) => `<${x}>`));
    }
    expect(found).toBeGreaterThan(RUNS / 4);
  });
});

describe('a text of any kind', () => {
  const N = 1_000_000;
  const names = (...own: string[]): Names => shared(pairsOf([own.map((name, i) => [`ICD-DEV-000${i + 1}`, name] as const)]), pairsOf([[]]), new Map());
  /** Far more than it takes. A time that grows with the square of the length would be hours. */
  const quick = (work: () => void) => { const t = performance.now(); work(); expect(performance.now() - t).toBeLessThan(5_000); };

  it.each([['{'], ['{{id:'], ['{id:'], ['{ICD-DEV-1'], ['{ICD-DEV-0001}'], ['1'], ['.'], ['. '], ['A '], [' '], ['A.'], ['😀']])('is read in a time that goes with its length: %j', (piece) => {
    const long = piece.repeat(N / piece.length);
    const n = names('ADC-1', 'A', '.'.repeat(5_000), ' '.repeat(3_000), '{'.repeat(2_000), 'A '.repeat(2_000).trim());
    for (const text of [long, `${long}}`, `ADC-1 ${long} ADC-1`]) quick(() => { unmarkText(n, text); markText(n, text); });
  });

  it('is found also where a name is very long', () => {
    const long = `${'(x+'.repeat(N / 3)}y`;
    const n = names(long, 'ADC-1');
    quick(() => {
      expect(markText(n, `to ${long}, ADC-1 and ${long}z`)).toBe(`to {ICD-DEV-0001}, {ICD-DEV-0002} and ${long}z`);
      expect(unmarkText(n, 'to {ICD-DEV-0001}, {{ICD-DEV-0002}')).toBe(`to ${long}, {ICD-DEV-0002}`);
    });
  });
});

it('stops at a bus without a name before anything is remembered of the project that is in order', () => {
  const p = named(sampleProject());
  const [i, bus] = [p.buses.findIndex((b) => p.devices.some((d) => d.ports.some((x) => x.bus === b.name))), structuredClone(p.buses)];
  const damaged = { ...p, buses: bus.map((b, k) => (k === i ? { ...b, name: undefined as unknown as string } : b)) };
  expect(() => stored(damaged)).toThrow('has no name');
  expect(stored(p).devices).toEqual(stored(named(structuredClone(sampleProject()))).devices);
});
