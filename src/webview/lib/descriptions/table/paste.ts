import type { Project, Signal } from '../../../model/types';
import { csvRows } from '../../csv';
import { plainName } from '../../newSignal';
import type { Cells, Col, TableRow } from './rows';

/** Reading rows that were copied from a spreadsheet or from a table of a PDF. Columns are told by their heading, else by what is in them. */

export type Kind = 'skip' | 'name' | 'label' | 'address' | 'sdi' | 'ssm' | 'bits' | 'first' | 'last' | 'width' | 'scale' | 'offset' | 'rate' | 'period' | 'unit' | 'min' | 'max' | 'range' | 'type' | 'values';

/** What the drop-down of a column offers, for words or for frames. */
export function kinds(words: boolean): [Kind, string][] {
  return [
    ['skip', 'Not used'], ['name', 'Signal name'], ...(words ? [['label', 'Label'], ['sdi', 'SDI'], ['ssm', 'SSM']] : [['address', 'ID']]) as [Kind, string][],
    ['bits', 'Bits, as 11-28'], ['first', words ? 'First bit' : 'Start bit'], ...(words ? [['last', 'Last bit']] as [Kind, string][] : []), ['width', words ? 'Data bits' : 'Length in bits'],
    ['scale', 'Scale'], ...(words ? [] : [['offset', 'Offset']] as [Kind, string][]), ['rate', 'Rate (Hz)'], ['period', 'Period (ms)'],
    ['unit', 'Unit'], ['min', 'Minimum'], ['max', 'Maximum'], ['range', 'Range'], ['type', 'Type'], ['values', 'Values'],
  ];
}

const HEADINGS: [RegExp, Kind][] = [
  [/^sdi\b/, 'sdi'], [/^ssm\b/, 'ssm'], [/label|^lbl\b/, 'label'], [/^(can[- ]?|message[- ]?|msg[- ]?|frame[- ]?)?(id|identifier)\b/, 'address'],
  [/^offset/, 'offset'], [/scale|resolution|factor|lsb value|^lsb$/, 'scale'], [/period|interval|\bms\b/, 'period'], [/rate|\bhz\b|frequency/, 'rate'],
  [/^(start|first)/, 'first'], [/^(last|end|stop)/, 'last'], [/length|width|^(no\.?|number) of bits|sig(nificant|\.)? bits|^size/, 'width'], [/^bits?\b|bit (position|range|field)/, 'bits'],
  [/^min/, 'min'], [/^max/, 'max'], [/range/, 'range'], [/^units?$|engineering unit/, 'unit'], [/^type|data type|format/, 'type'], [/values?|states?|enum|meaning/, 'values'],
  [/signal|name|parameter|^data$/, 'name'],
];
const UNIT = /^(kt|kts|ft|ft\/min|m|m\/s|km|nm|deg|deg\/s|°|°c|degc|c|k|pa|hpa|kpa|mbar|psi|%|v|a|w|s|ms|hz|n|kg|lb|g|rad|rad\/s|mach|bar|l|rpm)$/i;
const RANGE = /^\s*(-?[\d.]+)\s*(?:\.\.+|…|to|~|–|—|(?<=\d)\s*-)\s*\+?(-?[\d.]+)/i;
const number = (x: string) => /^[+-]?\d+(\.\d+)?$/.test(x.trim().replace(/^−/, '-'));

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

export function split(text: string): string[][] {
  const lines = text.split(/\r\n|\r|\n/).filter((x) => x.trim());
  if (!lines.length) return [];
  const most = (test: RegExp) => lines.filter((x) => test.test(x.trim())).length > lines.length / 2;
  if (most(/\t/)) return csvRows(lines.join('\n'), '\t').rows;
  for (const mark of [';', ',']) if (lines.every((x) => x.split(mark).length === lines[0].split(mark).length && x.includes(mark))) return csvRows(lines.join('\n'), mark).rows;
  if (most(/ {2,}/)) return lines.map((x) => x.trim().split(/ {2,}/));
  return lines.map(words);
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
  if (!asWords && free('address') && all((x) => /^0x[0-9a-f]+$/i.test(x))) return 'address';
  if (free('bits') && free('first') && all((x) => /^\d+\s*(-|–|\.\.)\s*\d+$/.test(x))) return 'bits';
  if (free('unit') && all((x) => UNIT.test(x))) return 'unit';
  if (free('rate') && all((x) => /^[\d.]+\s*hz$/i.test(x))) return 'rate';
  if (free('period') && all((x) => /^[\d.]+\s*ms$/i.test(x))) return 'period';
  if (free('type') && all((x) => /^(bool(ean)?|float|uint|int|enum(eration)?|bnr|bcd|discrete)$/i.test(x))) return 'type';
  if (free('name') && all((x) => /[a-z]{2}/i.test(x) && !number(x))) return 'name';
  return 'skip';
}

export interface Read {
  /** The heading line, if the first line is one. */
  heading?: string[];
  columns: Kind[];
  rows: string[][];
}

export function readPaste(text: string, asWords: boolean): Read {
  const all = split(text);
  if (!all.length) return { columns: [], rows: [] };
  const named = all[0].filter((x) => headingKind(x)).length;
  const heading = named > 0 && named >= Math.ceil(all[0].filter((x) => x.trim()).length / 2) && !all[0].some(number) ? all[0] : undefined;
  const rows = heading ? all.slice(1) : all;
  const width = Math.max(...all.map((x) => x.length));
  const taken = new Set<Kind>();
  const byHeading = Array.from({ length: width }, (_, i) => {
    let k = heading && headingKind(heading[i] ?? '');
    if (k === 'label' && !asWords) k = 'address';
    if (k === 'address' && asWords) k = 'label';
    if (!k || taken.has(k)) return undefined;
    taken.add(k);
    return k;
  });
  const columns = byHeading.map((k, i) => {
    if (k) return k;
    const guess = contentKind(rows.map((r) => r[i] ?? ''), asWords, taken);
    if (guess !== 'skip') taken.add(guess);
    return guess;
  });
  return { ...(heading ? { heading } : {}), columns, rows };
}

const figure = (x: string) => /^[+-]?\d+(\.\d+)?/.exec(x.trim().replace(/^[−–]/, '-').replace(/^\+/, ''))?.[0] ?? x.trim();

/** What one pasted line says, as cells. */
function cellsOf(line: string[], columns: Kind[]): Cells {
  const out: Cells = {};
  const put = (col: Col, x: string) => { if (x) out[col] = x; };
  columns.forEach((k, i) => {
    const x = (line[i] ?? '').trim();
    if (!x || k === 'skip' || x === '-' || x === '–') return;
    if (k === 'bits') {
      const m = /^(\d+)\D+(\d+)$/.exec(x);
      const [a, b] = m ? [Number(m[1]), Number(m[2])].sort((p, q) => p - q) : [Number(figure(x)), Number(figure(x))];
      if (Number.isFinite(a)) { put('first', String(a)); put('last', String(b)); }
    } else if (k === 'range') {
      const sym = /^(?:±|\+\/-)\s*([\d.]+)/.exec(x);
      const m = sym ? undefined : RANGE.exec(x);
      if (sym) { put('min', `-${sym[1]}`); put('max', sym[1]); }
      else if (m) { put('min', m[1]); put('max', m[2]); }
    } else if (k === 'period') {
      const ms = Number(figure(x));
      if (ms > 0) put('rate', String(Math.round(1000000 / ms) / 1000));
    } else if (k === 'type') {
      put('type', /bool|discrete|flag/i.test(x) ? 'bool' : /enum/i.test(x) ? 'enum' : /uint|unsigned/i.test(x) ? 'uint' : 'float');
    } else if (k === 'scale') {
      put('scale', figure(x));
      const unit = x.slice(figure(x).length).trim();
      if (UNIT.test(unit) && !out.unit) put('unit', unit);
    } else if (k === 'label') put('label', x.replace(/^0o/i, ''));
    else if (k === 'sdi' || k === 'ssm') { if (/=/.test(x)) put(k, x); }
    else if (k === 'rate' || k === 'min' || k === 'max' || k === 'offset' || k === 'first' || k === 'last' || k === 'width') put(k, figure(x));
    else put(k, x);
  });
  if (out.values) out.type ??= 'enum';
  if (out.width === '1' && !out.scale && !out.min) out.type ??= 'bool';
  return out;
}

/**
 * The pasted lines as rows of the table. A line of a signal that the table has fills its row; of another signal of the
 * project, or of a name that none has, it adds a row. `target` is the message that the added rows go into.
 */
export function pastedRows(p: Project, read: Read, rows: TableRow[], target: string): TableRow[] {
  const byName = new Map<string, Signal>();
  for (const s of p.signals) if (!s.retiredBy) byName.set(plainName(s.name), s);
  const out = [...rows];
  const filled = new Set<string>();
  read.rows.forEach((line, n) => {
    const cells = cellsOf(line, read.columns);
    if (!Object.keys(cells).length) return;
    const s = cells.name ? byName.get(plainName(cells.name)) : undefined;
    const { name, type, unit, min, max, values, ...wire } = cells;
    const at = s ? out.findIndex((x) => x.signalId === s.id && !filled.has(x.key)) : -1;
    if (at >= 0) {
      filled.add(out[at].key);
      // What was pasted makes a word or frame of its own, also where the port alone was missing.
      out[at] = { ...out[at], kind: 'add', given: wire };
    } else out.push({ key: `paste ${n}`, output: target, signalId: s?.id ?? '', kind: 'add', given: s ? wire : { type: 'float', ...cells } });
  });
  return out;
}
