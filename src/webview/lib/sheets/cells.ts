import { parseLabel } from '../../../core/protocols/arinc429';
import { NONE, type Column, type Measure } from './columns';
import { isBlank, shown, type GridCell } from './grid';

/** One cell as a value of its column, and back. Nothing is guessed: what does not read as one thing only does not read at all. */

export type Value = string | number | boolean | string[] | number[] | { from: number; to: number }[];
export type Got =
  | { value: Value; text: string }
  /** The file says that there is none. */
  | { none: true; text: string }
  /** `figure`: a number with a unit after it, in a column that names none. */
  | { bad: string; text: string; figure?: { n: number; unit: string } };

export interface UnitOf { value: string; label: string; read: (n: number) => number; words: RegExp }
const times = (k: number) => (n: number) => Number((n * k).toPrecision(12));
const over = (k: number) => (n: number) => Number((k / n).toPrecision(12));
/** What a number of each measure can be written in. The first is the one the project keeps, and the workbook's own. */
export const UNITS: Record<Exclude<Measure, 'address'>, UnitOf[]> = {
  frequency: [
    { value: 'Hz', label: 'Hz', read: (n) => n, words: /^(hz|hertz|1\/s|\/s|per second)$/i }, { value: 'kHz', label: 'kHz', read: times(1e3), words: /^khz$/i }, { value: 'MHz', label: 'MHz', read: times(1e6), words: /^mhz$/i },
    { value: 'ms', label: 'ms, as a period', read: over(1e3), words: /^(ms|msec|milliseconds?)$/i }, { value: 's', label: 's, as a period', read: over(1), words: /^(s|sec|seconds?)$/i },
  ],
  time: [
    { value: 'ms', label: 'ms', read: (n) => n, words: /^(ms|msec|milliseconds?)$/i }, { value: 's', label: 's', read: times(1e3), words: /^(s|sec|seconds?)$/i }, { value: 'us', label: 'µs', read: times(1e-3), words: /^([µμu]s|[µμu]sec|microseconds?)$/i },
  ],
  speed: [
    { value: 'bit/s', label: 'bit/s', read: (n) => n, words: /^(bits?\/s|bps|baud|b\/s)$/i }, { value: 'kbit/s', label: 'kbit/s', read: times(1e3), words: /^(kbits?\/s|kbps|kb\/s|kbaud)$/i }, { value: 'Mbit/s', label: 'Mbit/s', read: times(1e6), words: /^(mbits?\/s|mbps|mb\/s)$/i },
  ],
  percent: [{ value: '%', label: '%', read: (n) => n, words: /^(%|percent|pct)$/i }, { value: 'part', label: 'a part of 1', read: times(100), words: /^(fraction|ratio)$/i }],
};
/** How a frame ID without 0x or a leading zero is meant. */
export const ADDRESSES = [{ value: 'c', label: 'as a C number: 0x18F or 399' }, { value: 'hex', label: 'hexadecimal: 18F' }, { value: 'label', label: 'octal labels: 206' }] as const;

export const unitsOf = (c: Column): { value: string; label: string }[] => (!c.measure ? [] : c.measure === 'address' ? [...ADDRESSES] : UNITS[c.measure]);
export const ownUnit = (c: Column): string | undefined => unitsOf(c)[0]?.value;
/** The unit that a text names, such as the one in "Rate [kHz]". */
export const unitNamed = (c: Column, text: string): string | undefined => (c.measure && c.measure !== 'address' ? UNITS[c.measure].find((u) => u.words.test(text.trim()))?.value : undefined);

/** As people compare words: no case, no blanks to speak of. */
export const wordy = (s: string) => s.trim().toLowerCase().replace(/[\s_]+/g, ' ');

/**
 * A number and what stands after it. A comma can part thousands or decimals, depending on who wrote it, so a number with
 * one is not read. Neither is one with blanks in it.
 */
function numberIn(text: string): { n: number; rest: string } | undefined {
  const m = /^([-+−]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*(.*)$/s.exec(text.trim());
  const n = m ? Number(m[1].replace('−', '-')) : NaN;
  return m && Number.isFinite(n) ? { n, rest: m[2].trim() } : undefined;
}
const wholeIn = (text: string): number | undefined => {
  const t = text.trim();
  const n = /^0x[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : /^[-−]?\d+$/.test(t) ? Number(t.replace('−', '-')) : NaN;
  return Number.isSafeInteger(n) ? n : undefined;
};

const pieces = (text: string) => text.split(/[;\n]/).map((x) => x.trim()).filter(Boolean);

/** What the cell says, or undefined when it says nothing. `unit` is what a bare number is in. */
export function readCell(c: Column, cell: GridCell | undefined, unit?: string): Got | undefined {
  if (isBlank(cell)) return undefined;
  const text = shown(cell);
  const bad = (why: string): Got => ({ bad: why, text });
  const got = (value: Value): Got => ({ value, text });
  if (cell!.kind === 'error') return bad(cell!.formula ? 'the formula in it has no result' : 'it holds an error of the spreadsheet');
  if (cell!.kind === 'date') return bad('the file holds a date there. Format the cell as text and write it again');
  const plain = text.trim();
  if (plain === NONE) return { none: true, text };
  const checked = (n: number): Got => (c.min === undefined || n > c.min || (n === c.min && !c.above) ? got(n) : bad(c.above ? `it has to be above ${c.min}` : `it cannot be below ${c.min}`));
  switch (c.kind) {
    case 'id': case 'name': case 'text': case 'ref': {
      if (cell!.percent) return bad('the file holds a percentage there. Format the cell as text and write it again');
      // A text that says "(none)" is written with an apostrophe before it.
      const own = plain.replace(/^'(?='*\(none\)$)/, '').replace(/\r\n?/g, '\n');
      if (c.measure === 'address') return readAddress(own, cell!, unit, text);
      if (c.kind !== 'text' && own in {}) return bad('it cannot be used as a name');
      return got(own);
    }
    case 'refs': {
      const xs = pieces(plain);
      if (c.choices) { const hits = xs.map((x) => c.choices!.find((y) => y.some((z) => wordy(z) === wordy(x)))?.[0]); return hits.includes(undefined) ? bad(`it is none of ${c.choices.map(([, s]) => s).join(', ')}`) : got([...new Set(hits as string[])]); }
      return xs.some((x) => x in {}) ? bad('it cannot be used as a name') : got([...new Set(xs)]);
    }
    case 'yesno': {
      if (cell!.kind === 'yesno') return got(cell!.value);
      const w = wordy(plain);
      return ['yes', 'y', 'true', 'x', '1'].includes(w) ? got(true) : ['no', 'n', 'false', '0'].includes(w) ? got(false) : bad('it is neither yes nor no');
    }
    case 'choice': {
      const hit = c.choices!.find((x) => x.some((y) => wordy(y) === wordy(plain)));
      return hit ? got(hit[0]) : bad(`it is none of ${c.choices!.map(([, s]) => s).join(', ')}`);
    }
    case 'whole': { const n = typeof cell!.value === 'number' ? (Number.isSafeInteger(cell!.value) && !cell!.percent ? cell!.value : undefined) : wholeIn(plain); return n === undefined ? bad('it is not a whole number') : checked(n); }
    case 'numbers': { const xs = pieces(plain).map((x) => numberIn(x)); return xs.every((x) => x && !x.rest) ? got(xs.map((x) => x!.n)) : bad('it is not a list of numbers with semicolons between'); }
    case 'ranges': {
      const xs = pieces(plain).map((x) => { const [from, to = from, ...more] = x.split('..').map(wholeIn); return from === undefined || to === undefined || more.length || to < from ? undefined : { from, to }; });
      return xs.every((x) => x) ? got(xs as { from: number; to: number }[]) : bad('it is not a list such as 0; 250..255');
    }
    case 'number': {
      const percent = !!cell!.percent;
      const x = typeof cell!.value === 'number' ? { n: cell!.value, rest: '' } : cell!.kind === 'yesno' ? undefined : numberIn(plain);
      if (typeof cell!.value !== 'number' && /\d,\d/.test(plain)) return bad('a comma in a number can mean two things. Write it with a point and without commas');
      if (!x) return bad('it is not a number');
      if (!c.measure || c.measure === 'address') return percent ? bad('the file holds a percentage there') : x.rest ? { ...bad(`${x.rest} after the number is not expected`), figure: { n: x.n, unit: x.rest } } as Got : checked(x.n);
      if (percent) return c.measure === 'percent' ? checked(times(100)(x.n)) : bad('the file holds a percentage there');
      const is = x.rest ? unitNamed(c, x.rest) : unit;
      if (!is) return bad(x.rest ? `the unit ${x.rest} is not known here` : 'it has no unit');
      const n = UNITS[c.measure].find((u) => u.value === is)!.read(x.n);
      return Number.isFinite(n) ? checked(n) : bad('it is not a rate');
    }
  }
}

function readAddress(own: string, cell: GridCell, unit: string | undefined, text: string): Got {
  if (/^0x[0-9a-f]+$/i.test(own)) return { value: own, text };
  // A number has lost its leading zeros, and with them how it is counted, so somebody has to say.
  if (!unit) return { bad: 'it is not said how frame IDs are written', text };
  if (unit === 'hex') return /^[0-9a-f]+h?$/i.test(own) ? { value: `0x${own.replace(/h$/i, '').toUpperCase()}`, text } : { bad: 'it is not a hexadecimal number', text };
  if (unit === 'label') { const l = parseLabel(own); return l ? { value: l, text } : { bad: 'it is not an octal label from 0 to 377', text }; }
  if (cell.kind === 'number' && !Number.isSafeInteger(cell.value)) return { bad: 'it is not a whole number', text };
  return { value: own, text };
}

/** A value as the export writes it. A number stays one only where a spreadsheet cannot misread it. */
export function writeCell(c: Column, value: unknown): string | number | undefined {
  if (value === undefined || value === null) return undefined;
  switch (c.kind) {
    case 'number': case 'whole': return value as number;
    case 'yesno': return value ? 'Yes' : 'No';
    case 'choice': return c.choices!.find(([v]) => v === value)?.[1] ?? String(value);
    case 'refs': case 'numbers': return ((value as (string | number)[]).map((x) => c.choices?.find(([v]) => v === x)?.[1] ?? x)).join('; ');
    case 'ranges': return (value as { from: number; to: number }[]).map((r) => (r.from === r.to ? String(r.from) : `${r.from}..${r.to}`)).join('; ');
    default: { const s = String(value); return /^'*\(none\)$/.test(s.trim()) ? `'${s}` : s; }
  }
}
/** The same for a person to read in the preview. */
export const readable = (c: Column, value: unknown): string => {
  const s = writeCell(c, value);
  return s === undefined || s === '' ? 'nothing' : String(s);
};
