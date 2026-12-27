import type { Project, Signal } from '../../../../core/model/types';
import { csvRows, tabRows } from '../../../../core/csv';
import { isNumeric, plainName } from '../../../../core/newSignal';
import { conversion, sameUnit } from '../../../../core/units';
import { SDI_MEANS, SSM_MEANS, typeOfCell, type Cells, type Col, type Doubts, type TableRow } from './rows';

/**
 * Reading rows that were copied from a spreadsheet or from a table of a PDF. Columns are told by their heading, else by
 * what is in them. A figure is never dropped for a proposal: what cannot be read stays as it was pasted, and its row says why.
 */

export type Kind = 'skip' | 'ask' | 'name' | 'label' | 'address' | 'hexId' | 'decId' | 'sdi' | 'ssm' | 'bits' | 'first' | 'last' | 'width' | 'byte' | 'order' | 'scale' | 'offset' | 'rate' | 'period' | 'unit' | 'min' | 'max' | 'range' | 'type' | 'values';

/** What the drop-down of a column offers, for words or for frames. `ask` is offered only where the program has to ask. */
export function kinds(words: boolean): [Kind, string][] {
  const own: [Kind, string][] = words ? [['label', 'Label'], ['sdi', 'SDI'], ['ssm', 'SSM']] : [['address', 'ID'], ['hexId', 'ID in hex'], ['decId', 'ID in decimal'], ['order', 'Byte order'], ['byte', 'Start byte']];
  return [
    ['skip', 'Not used'], ['name', 'Signal name'], ...own,
    ['bits', 'Bits, as 11-28'], ['first', words ? 'First bit' : 'Start bit'], ['last', 'Last bit'], ['width', words ? 'Data bits' : 'Length in bits'],
    ['scale', 'Scale'], ['offset', 'Offset'], ['rate', 'Rate (Hz)'], ['period', 'Period (ms)'],
    ['unit', 'Unit'], ['min', 'Minimum'], ['max', 'Maximum'], ['range', 'Range'], ['type', 'Type'], ['values', 'Values'],
  ];
}

const HEADINGS: [RegExp, Kind][] = [
  [/^sdi\b/, 'sdi'], [/^ssm\b/, 'ssm'], [/label|^lbl\b/, 'label'], [/^(can[- ]?|message[- ]?|msg[- ]?|frame[- ]?)?(id|identifier)\b/, 'address'],
  [/endian|byte order|motorola|intel/, 'order'], [/full.?scale|\bdlc\b|payload|^(frame|message|msg) (length|size)/, 'skip'], [/^((start|first) )?byte( (no|number|offset|pos|position))?\.?$/, 'byte'],
  [/^offset/, 'offset'], [/^(no\.?|nr\.?|number|#) ?(of )?bits|(sig(nificant|\.)?|data|resolution)\W*bits/, 'width'], [/^lsb (bit|pos)/, 'first'], [/^msb\b/, 'last'],
  [/scale|resolution|factor|lsb value|^lsb$/, 'scale'], [/period|interval|\bms(ec)?\b/, 'period'], [/rate|\bhz\b|frequency/, 'rate'],
  [/^(start|first)/, 'first'], [/^(last|end|stop)/, 'last'], [/length|width|^size|^bits? (count|size|used)/, 'width'], [/^bits?\b|bit (position|range|field)/, 'bits'],
  [/^min|range min/, 'min'], [/^max|range max/, 'max'], [/range/, 'range'], [/^units?$|engineering unit/, 'unit'], [/^type|data type|format/, 'type'], [/values?|states?|enum|meaning/, 'values'],
  [/signal|name|parameter|^data$/, 'name'],
];
const UNIT = /^(kts?|knots?|ft|feet|ft\/min|fpm|m|m\/s|km|nm|deg|deg\/s|°|°c|degc|c|k|pa|hpa|kpa|mbar|psi|%|v|a|w|s|ms|hz|n|kg|lb|g|rad|rad\/s|mach|bar|l|rpm)$/i;
const number = (x: string) => /^[+-]?\d+(\.\d+)?$/.test(x.trim().replace(/^−/, '-'));
/** A unit behind a figure, without what says that the figure is of one count: "ft per count" is ft. */
const unitAfter = (text: string) => { const u = text.replace(/\s*(\/|\bper )\s*(lsb|bit|count)s?\.?$/i, '').trim(); return /^(lsb|bit|count)s?\.?$/i.test(u) ? '' : u; };
/** Written where there is nothing to say. */
export const NOTHING = /^([-–—]+|n\/?a|none)$/i;

/** Cells of a line that has single blanks only, as text copied from a PDF does: words that stand together are one cell. */
function words(line: string): string[] {
  const out: string[] = [];
  let text = false;
  for (const x of line.trim().split(/\s+/)) {
    const word = !/\d/.test(x) && !UNIT.test(x);
    if (word && text) out[out.length - 1] += ` ${x}`;
    else out.push(x);
    text = word;
  }
  return out;
}

export const split = (text: string): string[][] => cut(text).rows;

/** `loose`: only blanks part the cells, so that an empty one is not seen. */
export function cut(text: string): { rows: string[][]; loose: boolean } {
  const lines = text.split(/\r\n|\r|\n/).filter((x) => x.trim());
  if (!lines.length) return { rows: [], loose: false };
  const most = (test: RegExp) => lines.filter((x) => test.test(x.trim())).length > lines.length / 2;
  // A tab at the end stands before an empty cell, so it counts too.
  if (lines.filter((x) => x.includes('\t')).length > lines.length / 2) return { rows: tabRows(lines.join('\n')), loose: false };
  // A comma that only ever stands between digits is a decimal one.
  for (const mark of [';', ',']) if (lines.some((x) => mark === ';' || /,(?!\d)|(?<!\d),/.test(x)) && lines.every((x) => x.split(mark).length === lines[0].split(mark).length && x.includes(mark))) return { rows: csvRows(lines.join('\n'), mark).rows, loose: false };
  if (most(/ {2,}/)) return { rows: lines.map((x) => x.trim().split(/ {2,}/)), loose: true };
  return { rows: lines.map(words), loose: true };
}

const headingKind = (cell: string): Kind | undefined => {
  const x = cell.trim().toLowerCase().replace(/[_]+/g, ' ');
  return HEADINGS.find(([test]) => test.test(x))?.[1];
};

function contentKind(column: string[], asWords: boolean, taken: Set<Kind>): Kind {
  const cells = column.map((x) => x.trim()).filter(Boolean);
  const all = (test: (x: string) => boolean) => cells.length > 0 && cells.every(test);
  const free = (k: Kind) => !taken.has(k);
  if (asWords && free('label') && all((x) => /^[0-3]?[0-7]{3}$|^[0-7]{1,3}$/.test(x) && x.length === 3)) return 'label';
  if (!asWords && free('address') && all((x) => /^(0x[0-9a-f]+|[0-9a-f]+h)$/i.test(x))) return 'address';
  if (!asWords && free('order') && all((x) => /^(intel|motorola|little|big)\b/i.test(x))) return 'order';
  if (free('bits') && free('first') && all((x) => /^\d+\s*(-|–|\.\.)\s*\d+$/.test(x))) return 'bits';
  if (free('unit') && all((x) => UNIT.test(x))) return 'unit';
  if (free('rate') && all((x) => /^[\d.]+\s*hz$/i.test(x))) return 'rate';
  if (free('period') && all((x) => /^[\d.]+\s*ms$/i.test(x))) return 'period';
  if (free('type') && all((x) => /^(bool(ean)?|float|uint|int|enum(eration)?|bnr|bcd|discrete)$/i.test(x))) return 'type';
  if (free('name') && all((x) => /[a-z]{2}/i.test(x) && !number(x))) return 'name';
  return 'skip';
}

/** A heading that says itself that the column holds places: "Bit", "Bit position", "Bits, from-to". */
const PLACES = /^bit\b|position|range|field|from|numbers?\b|\bno\b/;
/**
 * What a column "Bits" holds: the places of the bits, or how many there are. Suppliers write both under one heading, so
 * the cells and the columns beside it tell. Where they do not, a person is asked.
 */
function bitsKind(heading: string, column: string[], beside: (Kind | undefined)[]): Kind {
  const cells = column.map((x) => x.trim()).filter((x) => x && !NOTHING.test(x));
  const has = (k: Kind) => beside.includes(k);
  if (PLACES.test(heading.trim().toLowerCase().replace(/_+/g, ' ')) || !cells.length || cells.some((x) => !/^\d+(\s*bits?)?$/i.test(x))) return 'bits';
  if (cells.every((x) => /bit/i.test(x))) return has('width') ? 'ask' : 'width';
  if (has('first') || has('last')) return has('width') ? 'ask' : 'width';
  return has('width') ? 'bits' : 'ask';
}

export interface Read {
  /** The heading line, if the first line is one. */
  heading?: string[];
  columns: Kind[];
  rows: string[][];
  words: boolean;
  /** Lines with another number of cells than the rest, by their place in `rows`. Only blanks part them, so an empty cell has moved the others. */
  uneven: number[];
}

/** The lines with another number of cells than the heading, or than most, by their place. */
export function unevenOf(rows: string[][], heading?: string[]): number[] {
  const counts = new Map<number, number>();
  for (const x of rows) counts.set(x.length, (counts.get(x.length) ?? 0) + 1);
  const usual = heading?.length ?? [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  return rows.flatMap((x, i) => (x.length === usual ? [] : [i]));
}
export const UNEVEN = 'This line has more or fewer cells than the others. Mend it in the pasted text.';

/** `mapped`: what a person chose for a column, by its number. */
export function readPaste(text: string, asWords: boolean, mapped: Record<number, Kind> = {}): Read {
  const { rows: all, loose } = cut(text);
  if (!all.length) return { columns: [], rows: [], words: asWords, uneven: [] };
  const named = all[0].filter((x) => headingKind(x)).length;
  const heading = named > 0 && named >= Math.ceil(all[0].filter((x) => x.trim()).length / 2) && !all[0].some(number) ? all[0] : undefined;
  const rows = heading ? all.slice(1) : all;
  const width = Math.max(...all.map((x) => x.length));
  const offered = new Set(kinds(asWords).map(([k]) => k));
  const taken = new Set<Kind>();
  // "LSB" is a scale, but beside "MSB" it is the first bit.
  const ends = heading?.some((x) => headingKind(x) === 'last');
  const byHeading = Array.from({ length: width }, (_, i) => {
    let k = heading && headingKind(heading[i] ?? '');
    if (k === 'scale' && ends && /^lsb$/i.test(heading![i].trim())) k = 'first';
    if (k === 'label' && !asWords) k = 'address';
    if (k === 'address' && asWords) k = 'label';
    if (k === 'address' && /hex/i.test(heading![i])) k = 'hexId';
    if (k === 'address' && /\bdec/i.test(heading![i])) k = 'decId';
    if (!k || taken.has(k) || !offered.has(k)) return undefined;
    taken.add(k);
    return k;
  });
  const guessed = byHeading.map((k, i) => {
    if (k) return k;
    const guess = contentKind(rows.map((r) => r[i] ?? ''), asWords, taken);
    if (guess !== 'skip') taken.add(guess);
    return guess;
  }).map((k, i) => mapped[i] ?? k);
  const columns = guessed.map((k, i) => (k === 'bits' && mapped[i] === undefined && byHeading[i] ? bitsKind(heading![i], rows.map((r) => r[i] ?? ''), guessed.filter((_, j) => j !== i)) : k));
  return { ...(heading ? { heading } : {}), columns, rows, words: asWords, uneven: loose ? unevenOf(rows, heading) : [] };
}

/** A number with a unit behind it or none. Undefined where it could be read in two ways, such as 60,000, or not at all. */
export function figure(text: string): { n: string; unit: string } | undefined {
  const x = text.replace(/[\u00a0\u202f]/g, ' ').trim().replace(/^[−–]\s*/, '-').replace(/^\+\s*/, '');
  const m = /^(-?)(\d[\d.,]*|[.,]\d+)(e[+-]?\d+)?\s*((?!x\d)[a-z°%µ][a-z°%µ/²³·*^.\- ]*\d?)?$/i.exec(x);
  if (!m) return undefined;
  let digits = m[2];
  if (/^\d{1,3}(,\d{3})+\.\d+$/.test(digits) || /^\d{1,3}(,\d{3}){2,}$/.test(digits)) digits = digits.replace(/,/g, '');
  else if (/^0?,\d+$/.test(digits) || (/^\d+,\d+$/.test(digits) && !/,\d{3}$/.test(digits))) digits = digits.replace(',', '.');
  const n = `${m[1]}${digits}${m[3] ?? ''}`;
  return Number.isFinite(Number(n)) ? { n: m[3] ? String(Number(n)) : n, unit: (m[4] ?? '').trim() } : undefined;
}

function rangeOf(text: string): { min: string; max: string; unit: string } | undefined {
  const x = text.replace(/−/g, '-').trim();
  const even = /^(?:±|\+\/-)\s*(.+)$/.exec(x);
  const both = even ? undefined : /^(.*?\d\D*?)\s*(?:\.\.+|…|\bto\b|~|–|—|\/(?=\s*[+-]))\s*(.+)$/i.exec(x) ?? /^(-?[\d.,]+)\s*-\s*(-?[\d.,]+.*)$/.exec(x);
  const [a, b] = even ? [figure(even[1]), figure(even[1])] : both ? [figure(both[1]), figure(both[2])] : [];
  return a && b ? { min: even ? `-${a.n}` : a.n, max: b.n, unit: b.unit || a.unit } : undefined;
}

const SAME: Record<string, string> = { kts: 'kt', knot: 'kt', knots: 'kt', feet: 'ft', foot: 'ft', fpm: 'ft/min', '°': 'deg', degree: 'deg', degrees: 'deg', '°/s': 'deg/s', '°c': 'c', degc: 'c', 'deg c': 'c', celsius: 'c', sec: 's', percent: '%', volt: 'v', volts: 'v', lbs: 'lb', litre: 'l', litres: 'l' };
const plainUnit = (x: string) => { const u = x.trim().toLowerCase().replace(/\.$/, ''); return SAME[u] ?? u; };
/** Whether a table and a signal mean one unit. Capitals can change it a billion times (mW and MW), so where nothing but they differ, only the units that the program knows are taken for one. */
export function oneUnit(a: string, b: string): boolean {
  const known = conversion(a, b);
  if (!('problem' in known)) return sameUnit(a, b);
  const [x, y] = [a.trim(), b.trim()];
  if (known.problem === 'unit-incompatible' || (x !== y && x.toLowerCase() === y.toLowerCase() && !Object.hasOwn(SAME, x.toLowerCase()))) return false;
  return plainUnit(x) === plainUnit(y);
}

/** The two bits of an SDI or SSM with what they mean. A spreadsheet drops the 0 of 01, and some tables count 0 to 3. */
function codeText(part: 'sdi' | 'ssm', text: string, numeric: boolean): string {
  const m = /^["']?([01]{2}|[0-3])b?["']?(?:\s*[=:\s-]\s*(.+))?$/i.exec(text);
  if (!m) return text;
  const bits = m[1].length === 2 ? m[1] : Number(m[1]).toString(2).padStart(2, '0');
  const means = (part === 'sdi' ? SDI_MEANS : SSM_MEANS[numeric ? 'number' : 'discrete'])[bits];
  return `${bits} = ${m[2]?.trim() || means}`;
}

/** Whether the bits of the pasted table count from 0 or from 1, as far as it shows. It is asked beside the table. */
export function countsFrom(read: Read): 0 | 1 {
  const at = (k: Kind) => read.columns.flatMap((c, i) => (c === k ? read.rows.flatMap((r) => (r[i] ?? '').match(/\d+/g)?.map(Number) ?? []) : []));
  const all = [...at('bits'), ...at('first'), ...at('last')];
  // The data of a word ends at bit 28 or, with the sign, 29. A frame begins at its first bit.
  if (read.words) return all.length && Math.max(...all) === 27 ? 0 : 1;
  return all.length && Math.min(...all) === 1 ? 1 : 0;
}
export const hasBits = (read: Read): boolean => read.columns.some((k) => k === 'bits' || k === 'first' || k === 'last');

export interface Line { cells: Cells; doubts: Doubts; notes: string[] }

/** What one pasted line says, as cells. `s` is the signal if the project has it. */
export function lineOf(line: string[], read: Read, s: Signal | undefined, from: 0 | 1): Line {
  const { columns, words: asWords } = read;
  const out: Cells = {};
  const doubts: Doubts = {};
  const notes: string[] = [];
  const doubt = (col: Col | 'row', text: string) => { doubts[col] ??= text; };
  const at = (k: Kind) => { const x = (line[columns.indexOf(k)] ?? '').trim(); return columns.includes(k) && !NOTHING.test(x) ? x : ''; };
  const heading = (k: Kind) => read.heading?.[columns.indexOf(k)] ?? '';
  const put = (col: Col, x: string) => { if (x) out[col] = x; };
  put('name', at('name'));

  const kind = at('type');
  if (/bcd/i.test(kind)) doubt('row', 'BCD is not made in this table. Leave the row out.');
  if (!asWords && /float ?\d|ieee|single|double/i.test(kind)) doubt('row', 'A value sent as IEEE float is entered with Add frame. Leave the row out.');
  const type = /bool|discrete|flag/i.test(kind) ? 'bool' : /enum/i.test(kind) ? 'enum' : /uint|unsigned/i.test(kind) ? 'uint' : kind ? 'float' : '';
  put('values', at('values').replace(/\s*[;|\n]\s*/g, ', '));

  // Figures, with the unit that some have.
  let unit = at('unit');
  const units: [Col, string][] = [];
  for (const k of ['scale', 'offset', 'min', 'max'] as const) {
    const got = figure(at(k));
    put(k, got?.n ?? at(k));
    if (got?.unit) units.push([k, got.unit]);
  }
  if (at('range')) {
    const got = rangeOf(at('range'));
    if (got) { put('min', got.min); put('max', got.max); if (got.unit) units.push(['min', got.unit]); }
    else if (s) notes.push(`Range in the table: ${at('range')}.`);
    else { put('min', at('range')); doubt('min', 'Enter the minimum and the maximum.'); }
  }
  // Whatever stands behind a figure is its unit, such as kg/l: none is dropped for not being in a list.
  if (!unit) unit = units.map(([, u]) => unitAfter(u)).find(Boolean) ?? '';
  put('unit', unit);
  const want = s ? s.unit ?? '' : unit;
  const other = [...units.map(([k, u]) => [k, unitAfter(u)] as const).filter(([, u]) => u), ...(s && unit && !units.length ? [['unit', unit] as const] : [])].find(([, u]) => want && !oneUnit(u, want));
  if (other && isNumeric(s?.type ?? 'float')) {
    const text = `The table has ${other[1]}, the signal ${want}.`;
    if (out.scale) doubt('scale', text); else notes.push(text);
  }

  if (s) {
    const [min, max] = [out.min, out.max].map((x) => (x === undefined ? undefined : Number(x)));
    if ((min !== undefined && min !== s.min) || (max !== undefined && max !== s.max)) notes.push(`Range in the table: ${out.min ?? '?'} to ${out.max ?? '?'}. The signal keeps ${s.min ?? '?'} to ${s.max ?? '?'}.`);
    if ((type === 'bool' || type === 'enum') && isNumeric(s.type)) doubt('row', `The table says ${kind}, and ${s.name} is a number.`);
  } else {
    // "uint16" with a scale of 0.25 is how it is sent. The value itself is not a whole number.
    const whole = [out.scale, out.min, out.max, out.offset].every((x) => !x || Number.isInteger(Number(x)));
    put('type', type === 'uint' && !whole && !(Number(out.min) < 0) ? 'float' : type || (out.values ? 'enum' : at('width') === '1' && !out.scale && !out.min ? 'bool' : 'float'));
    if (out.values && out.type !== 'enum') notes.push(`Not kept: ${out.values}.`);
  }
  const numeric = isNumeric(s?.type ?? typeOfCell(out.type));

  // Rate or period. The unit in the cell counts before that of the heading.
  for (const k of ['rate', 'period'] as const) {
    const x = at(k);
    if (!x) continue;
    const got = figure(x);
    const u = (got?.unit || (/\bs(ec)?\b/i.test(heading(k)) ? 's' : k === 'period' ? 'ms' : 'hz')).toLowerCase();
    const n = Number(got?.n);
    const hz = !(n > 0) ? undefined : /^hz$/.test(u) ? got!.n : /^ms(ec)?$/.test(u) ? String(Math.round(1000000 / n) / 1000) : /^s(ec)?$/.test(u) ? String(Math.round(1000 / n) / 1000) : undefined;
    if (hz && out.rate && Math.abs(Number(hz) / Number(out.rate) - 1) > 0.02) doubt('rate', `The period in the table makes ${hz} Hz.`);
    else out.rate ??= hz ?? x;
    if (!hz) doubt('rate', 'Enter the rate in Hz.');
  }

  if (asWords) {
    const label = at('label').replace(/^0o/i, '').replace(/\s*\(?oct(al)?\)?$/i, '');
    const base = /hex/i.test(heading('label')) ? 16 : /\bdec/i.test(heading('label')) ? 10 : 8;
    put('label', base !== 8 && Number.isFinite(parseInt(label, base)) ? parseInt(label, base).toString(8).padStart(3, '0') : label);
    for (const k of ['sdi', 'ssm'] as const) {
      put(k, at(k) && codeText(k, at(k), numeric));
      if (out[k] && !/^[01]{2}\s*=/.test(out[k]!)) doubt(k, `Enter the two bits and what they mean, such as ${k === 'sdi' ? '01 = unit 1' : '11 = normal operation'}.`);
    }
    if (Number(out.offset)) doubt('row', 'A number in a word has no offset. Leave the row out.');
  } else {
    const k = (['address', 'hexId', 'decId'] as const).find((x) => at(x));
    if (k) {
      const x = at(k);
      const hex = /^0x([0-9a-f]+)$/i.exec(x)?.[1] ?? /^([0-9a-f]+)h$/i.exec(x)?.[1] ?? (k === 'hexId' || (k === 'address' && /[a-f]/i.test(x)) ? /^[0-9a-f]+$/i.exec(x)?.[0] : undefined);
      put('address', hex ? `0x${hex.toUpperCase()}` : k === 'decId' && /^\d+$/.test(x) ? `0x${Number(x).toString(16).toUpperCase()}` : x);
      if (!hex && k === 'address' && /^\d+$/.test(x)) doubt('address', 'Hex or decimal? Choose it for the column above, or enter 0x and the ID.');
    }
    if (/motorola|big|msb/i.test(at('order')) || (at('first') && /msb|motorola/i.test(heading('first')))) doubt('row', 'Motorola (big-endian) is entered with Add frame. Leave the row out.');
  }

  if (at('ask')) doubt('row', `“${heading('ask').trim()}” says ${at('ask')}. Choose above that column whether it is the number of bits or the position of a bit.`);
  bitsOf(at, heading, asWords, numeric, from, put, doubt);
  return { cells: out, doubts, notes };
}

/** Where the value is, in the way the port counts it: a word from 1, a frame from 0. What cannot be is a doubt. */
function bitsOf(at: (k: Kind) => string, heading: (k: Kind) => string, asWords: boolean, numeric: boolean, from: 0 | 1, put: (col: Col, x: string) => void, doubt: (col: Col, text: string) => void): void {
  const start: Col = asWords ? 'first' : 'start';
  const shift = (asWords ? 1 : 0) - from;
  const whole = (x: string) => { const n = /^\d+$/.test(x) ? Number(x) : NaN; return Number.isNaN(n) ? undefined : n + shift; };
  let first = whole(at('first')), last = whole(at('last'));
  if (at('bits')) {
    const m = /^(?:bits?\s*)?(\d+)(?:\s*(?:-|–|—|\.\.+|…|:|to)\s*(\d+))?$/i.exec(at('bits'));
    if (m) { first ??= whole(m[1]); last ??= whole(m[2] ?? m[1]); } else { put(start, at('bits')); doubt(start, 'Enter the first bit.'); }
  }
  if (at('first') && first === undefined) put(start, at('first'));
  if (at('last') && last === undefined) { put('last', at('last')); doubt(asWords && !numeric ? 'last' : start, `The last bit in the table is ${at('last')}.`); }
  // 28-14 and 14-28 are the same bits.
  if (first !== undefined && last !== undefined && first > last) [first, last] = [last, first];

  const size = figure(at('width'));
  const bytes = /^bytes?$/i.test(size?.unit ?? '') || (/byte/i.test(heading('width')) && !size?.unit);
  const width = size && (bytes || !size.unit || /^bits?$/i.test(size.unit)) ? Number(size.n) * (bytes ? 8 : 1) : undefined;
  if (at('width') && width === undefined) { put('width', at('width')); doubt(asWords ? start : 'width', `The length in the table is ${at('width')}.`); }

  if (first === undefined && !at('first') && last !== undefined && width !== undefined && last >= width) {
    first = last - width + 1;
    // Some tables count the sign among the bits and some do not.
    if (asWords && numeric && last === 29) doubt('first', `The table ends at bit 29, the sign. The value begins at bit ${first} if the ${width} bits count the sign, and at ${first - 1} if not.`);
  }

  if (asWords && numeric) {
    if (last !== undefined && last !== 28 && last !== 29) doubt('first', `The table ends the value at bit ${last}. A number ends at bit 28.`);
    if (width !== undefined && first !== undefined && width !== 29 - first && width !== 30 - first) doubt('first', `${width} data bits begin at bit ${29 - width}, and the table says ${first}.`);
  } else if (width !== undefined && first !== undefined && last !== undefined && last - first + 1 !== width) doubt(asWords ? 'last' : 'width', `Bits ${first} to ${last} are not ${width} bits.`);
  if (first !== undefined) put(start, String(first));
  if (last !== undefined && asWords) put('last', String(last));
  if (width !== undefined) put('width', String(width));
  else if (!asWords && first !== undefined && last !== undefined) put('width', String(last - first + 1));
  if (at('byte')) { put('start', at('first') || `byte ${at('byte')}`); doubt('start', 'The table counts by byte. Enter the start bit in the frame.'); }
}

/**
 * The pasted lines as rows of the table. A line of a signal that the table has fills its row; of another signal of the
 * project, or of a name that none has, it adds a row. `target` is the message that the added rows go into.
 */
export function pastedRows(p: Project, read: Read, rows: TableRow[], target: string, from: 0 | 1 = countsFrom(read)): TableRow[] {
  const byName = new Map<string, Signal>();
  for (const s of p.signals) if (!s.retiredBy) byName.set(plainName(s.name), s);
  const out = [...rows];
  const keys = new Set<string>();
  const filled = new Set<string>();
  // Cells that are merged come with their text in the first row only. What then is empty is not filled by a proposal.
  const merged = (['sdi', 'ssm', 'rate', 'period'] as const).filter((k) => read.columns.includes(k) && read.rows.some((r) => r[read.columns.indexOf(k)]?.trim()));
  read.rows.forEach((line, n) => {
    if (!line.some((x, i) => x.trim() && read.columns[i] !== 'skip')) return;
    const called = (line[read.columns.indexOf('name')] ?? '').trim();
    const s = called ? byName.get(plainName(called)) : undefined;
    const { cells, doubts, notes } = lineOf(line, read, s, from);
    if (read.uneven.includes(n)) doubts.row = UNEVEN;
    const empty = [...new Set(merged.filter((k) => !line[read.columns.indexOf(k)]?.trim()).map((k): Col => (k === 'period' ? 'rate' : k)))].filter((k) => cells[k] === undefined);
    const { name, type, unit, min, max, values, ...wire } = cells;
    const read1 = { given: s ? wire : cells, ...(Object.keys(doubts).length ? { doubts } : {}), ...(notes.length ? { note: notes.join(' ') } : {}), ...(empty.length ? { empty } : {}) };
    const at = s ? out.findIndex((x) => x.signalId === s.id && !filled.has(x.key)) : -1;
    if (at >= 0) {
      filled.add(out[at].key);
      // What was pasted makes a word or frame of its own, also where the port alone was missing.
      out[at] = { ...out[at], kind: 'add', ...read1 };
      return;
    }
    // By its name, so that what was typed stays with it when the text is mended.
    let key = `paste ${plainName(called) || n}`;
    while (keys.has(key)) key += '+';
    keys.add(key);
    out.push({ key, output: target, signalId: s?.id ?? '', kind: 'add', ...read1 });
  });
  return out;
}
