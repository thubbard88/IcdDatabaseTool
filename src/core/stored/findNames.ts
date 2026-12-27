/**
 * Finds names, and IDs in braces, in running text. The time goes with the length of the text, whatever it holds: a text comes from the
 * database, and one text must not hold up everybody who opens the project. So nothing here is a pattern that can start over at each
 * character, and names are no part of a pattern, which has a largest size.
 */

/** An ID in braces, as {ICD-DEV-0003} or {id:A-7}. It ends before `end`. */
export interface Token { at: number; end: number; /** With more than one brace in front, which stands for braces that somebody typed. */ doubled: boolean; ref: string }

const [OPEN, CLOSE] = [0x7b, 0x7d];
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;

/** Where an ID that starts here ends, before the brace that closes it. Undefined for anything else. */
function refEnd(text: string, from: number): number | undefined {
  let to: number;
  if (text.startsWith('id:', from)) {
    to = from + 3;
    for (let c = text.charCodeAt(to); to < text.length && c !== OPEN && c !== CLOSE; c = text.charCodeAt(to)) to++;
    if (to === from + 3) return undefined;
  } else if (text.startsWith('ICD-DEV-', from) || text.startsWith('ICD-BUS-', from)) {
    to = from + 8;
    while (isDigit(text.charCodeAt(to))) to++;
    if (to === from + 8) return undefined;
  } else return undefined;
  return text.charCodeAt(to) === CLOSE ? to : undefined;
}

export function tokensIn(text: string): Token[] {
  const out: Token[] = [];
  for (let at = text.indexOf('{'); at >= 0;) {
    let from = at + 1;
    while (text.charCodeAt(from) === OPEN) from++;
    const to = refEnd(text, from);
    if (to !== undefined) out.push({ at, end: to + 1, doubled: from > at + 1, ref: text.slice(from, to) });
    // Braces in a row stand before one ID or before none, so all of them are done with.
    at = text.indexOf('{', to === undefined ? from : to + 1);
  }
  return out;
}

const WORD = /[\p{L}\p{N}_-]/u;
const isWord = (c: number): boolean => (c < 0x80 ? isDigit(c) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f || c === 0x2d : WORD.test(String.fromCodePoint(c)));

/** Where a name can start and where it can end: beside no letter, digit, _ or -, and not within a character. */
const [START, END] = [1, 2];
function edges(text: string): Uint8Array {
  const out = new Uint8Array(text.length + 1);
  out[0] = START;
  for (let i = 0; i < text.length;) {
    const c = text.codePointAt(i)!;
    const next = i + (c > 0xffff ? 2 : 1);
    if (!isWord(c)) { out[i] |= END; out[next] |= START; }
    i = next;
  }
  out[text.length] |= END;
  return out;
}

/** Sums of the start of a text up to each place, from which the sum of any piece follows without reading the piece. */
const BASE = 0x2c1b3c6d;
function sums(text: string): Int32Array {
  const out = new Int32Array(text.length + 1);
  for (let i = 0; i < text.length; i++) out[i + 1] = (Math.imul(out[i], BASE) + text.charCodeAt(i) + 1) | 0;
  return out;
}
function power(n: number): number {
  let out = 1;
  for (let x = BASE; n > 0; n = Math.floor(n / 2), x = Math.imul(x, x)) if (n % 2) out = Math.imul(out, x);
  return out;
}

interface Length { length: number; power: number; bySum: Map<number, string[]> }
/** Longest first, as "ADC 1 B" is not "ADC 1" with something after it. */
function byLength(names: Iterable<string>): Length[] {
  const out = new Map<number, Length>();
  for (const name of new Set(names)) {
    const own = out.get(name.length) ?? { length: name.length, power: power(name.length), bySum: new Map<number, string[]>() };
    out.set(name.length, own);
    const sum = sums(name)[name.length];
    own.bySum.set(sum, [...(own.bySum.get(sum) ?? []), name]);
  }
  return [...out.values()].sort((a, b) => b.length - a.length);
}

/** Puts something else in the place of each of these names in a text: a whole name, and not a part of a longer one. No name is empty. */
export type Rename = (text: string, by: (name: string) => string) => string;
export function finder(names: Iterable<string>): Rename {
  // Most lists of names never meet a text.
  let made: Length[] | undefined;
  return (text, by) => {
    made ??= byLength(names);
    if (!text || made.at(-1)!.length > text.length) return text;
    const [edge, sum] = [edges(text), sums(text)];
    const lengths = made.filter((x) => x.length <= text.length);
    let out = '';
    let done = 0;
    for (let at = 0; at < text.length;) {
      const name = edge[at] & START ? nameAt(text, at, lengths, edge, sum) : undefined;
      if (name === undefined) { at++; continue; }
      out += text.slice(done, at) + by(name);
      at += name.length;
      done = at;
    }
    return done ? out + text.slice(done) : text;
  };
}

function nameAt(text: string, at: number, lengths: Length[], edge: Uint8Array, sum: Int32Array): string | undefined {
  for (const { length, power: p, bySum } of lengths) {
    const end = at + length;
    if (end > text.length || !(edge[end] & END)) continue;
    const found = bySum.get((sum[end] - Math.imul(sum[at], p)) | 0)?.find((name) => text.startsWith(name, at));
    if (found !== undefined) return found;
  }
  return undefined;
}
