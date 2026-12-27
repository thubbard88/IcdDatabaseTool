import type { Frame, Signal } from '../model/types';
import { isNumeric, layoutSignals } from '../onWire';

/**
 * What the sign / status matrix of an ARINC 429 word says (issue 374). A layout keeps the words of the supplier, such as
 * "11 = normal operation". Two of them are compared by what they mean, and that depends on how the word is encoded
 * (ARINC 429 part 1): in a BNR or a discrete word one code stands for good data, in a BCD word two do, one for each sign.
 */

export type SsmEncoding = 'BNR' | 'BCD' | 'discrete';
type Meaning = 'normal' | 'failure' | 'no data' | 'test' | 'plus' | 'minus';

const COMMON: [Meaning, string[]][] = [
  ['failure', ['failure warning', 'fail warning', 'failure', 'fail', 'failed', 'fw']],
  ['no data', ['no computed data', 'non computed data', 'ncd']],
  ['test', ['functional test', 'func test', 'test']],
];
const GOOD: [Meaning, string[]] = ['normal', ['normal operation', 'normal', 'normal op', 'valid', 'valid data', 'data valid', 'verified data', 'verified']];
const SIGN: [Meaning, string[]][] = [
  ['plus', ['plus', '+', 'positive', 'north', 'east', 'right', 'to', 'above']],
  ['minus', ['minus', '-', '−', 'negative', 'south', 'west', 'left', 'from', 'below']],
];
const table = (rows: [Meaning, string[]][]) => new Map(rows.flatMap(([meaning, words]) => words.map((w) => [w, meaning] as const)));
const [GOOD_WORDS, SIGN_WORDS] = [table([GOOD]), table(SIGN)];
const KNOWN: Record<SsmEncoding, ReadonlyMap<string, Meaning>> = { BNR: table([...COMMON, GOOD]), discrete: table([...COMMON, GOOD]), BCD: table([...COMMON, ...SIGN]) };

const plain = (t: string) => t.toLowerCase().replace(/[._"“”]/g, ' ').replace(/(?<=[a-z])-(?=[a-z])/g, ' ').replace(/\s+/g, ' ').trim();
/** "verified data / normal operation" is two names for one thing, or for two. */
const partsOf = (t: string) => t.split(/[/()]|\bor\b/i).map(plain).filter(Boolean);

/** The codes that a layout tells, each with every text for it. */
function matrixOf(f: Frame): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [, code, text] of (f.layout?.fields.find((x) => x.tag === 'SSM')?.detail ?? '').matchAll(/\b([01]{2})\s*=\s*([^·,;]*?[^·,;\s]|\s)\s*(?=[·,;]|\b[01]{2}\s*=|$)/g)) out.set(code, [...(out.get(code) ?? []), text]);
  return out;
}

/** How a word is encoded, as far as it matters here. A layout has no field for BCD, so its own words say it. */
function encodingOf(f: Frame, matrix: Map<string, string[]>, signals: readonly Signal[]): SsmEncoding {
  if (f.layout?.fields.some((x) => /\bbcd\b/i.test(`${x.tag} ${x.name} ${x.detail}`)) || [...matrix.values()].flat().some((t) => partsOf(t).some((w) => SIGN_WORDS.has(w)))) return 'BCD';
  return layoutSignals(f.layout).some((id) => { const s = signals.find((x) => x.id === id); return s && isNumeric(s.type); }) ? 'BNR' : 'discrete';
}

/** What one code means, or why nobody can say it. */
function meaningOf(texts: string[], encoding: SsmEncoding): { is: Meaning } | { why: string } {
  const text = texts.join(', ');
  const parts = texts.flatMap(partsOf);
  if (encoding === 'BCD' && parts.some((w) => GOOD_WORDS.has(w))) return { why: `“${text}” does not say the sign, which the SSM of a BCD word has.` };
  const all = new Set(parts.map((w) => KNOWN[encoding].get(w)));
  if (!all.size || all.has(undefined)) return { why: `“${text}” is not a known meaning in a ${encoding} word.` };
  return all.size > 1 ? { why: `“${text}” has several meanings.` } : { is: [...all][0]! };
}

export interface SsmRow { label: string; sent?: string; expected: string; same: boolean; why?: string }

/** A row for each code that the receiver names. Codes that only the sender names do no harm. `oneRecord` as in compare.ts. */
export function ssmRows(sent: Frame, expected: Frame, signals: readonly Signal[], oneRecord = false): SsmRow[] {
  const [has, wants] = [matrixOf(sent), matrixOf(expected)];
  if (!wants.size) return [];
  const [a, b] = [encodingOf(sent, has, signals), encodingOf(expected, wants, signals)];
  const encoding = a === 'BCD' ? a : b;
  const known = (texts: string[] | undefined) => { const m = texts && meaningOf(texts, encoding); return m && 'is' in m ? m.is : undefined; };
  return [...wants].sort(([x], [y]) => x.localeCompare(y)).map(([code, texts]): SsmRow => {
    const row = { label: `SSM ${code}`, expected: texts.join(', ') };
    const other = has.get(code);
    if (!other) {
      // The sender has another code for the very thing that the receiver waits for here, so it never comes under this one.
      const meaning = known(texts);
      const moved = meaning && [...has].find(([c, t]) => known(t) === meaning && known(wants.get(c)) !== meaning);
      return moved ? { label: 'SSM', sent: `${moved[0]} ${moved[1].join(', ')}`, expected: `${code} ${row.expected}`, same: false } : { ...row, same: false, why: `The sender does not say what SSM ${code} means.` };
    }
    const said = { ...row, sent: other.join(', ') };
    if (oneRecord && said.sent === said.expected) return { ...said, same: true };
    const [m, n] = [meaningOf(other, encoding), meaningOf(texts, encoding)];
    const why = [...new Set([m, n].flatMap((x) => ('why' in x ? [x.why] : [])))].join(' ');
    return why ? { ...said, same: false, why } : { ...said, same: known(other) === known(texts) };
  });
}
