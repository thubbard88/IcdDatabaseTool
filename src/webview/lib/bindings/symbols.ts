import type { ListedSymbol, SymbolList } from '../../model/types';
import { csvRows } from '../csv';
import { once } from '../once';
import type { Integration } from './data';
import type { Code } from './resolve/types';

/**
 * The list of the names that the software of an endpoint really has: reading it from a CSV file, and holding a variable
 * against it (issue 339). The resolver, the cells and the preview of a list all judge with `judge`. lib/bindings/edit.ts
 * puts a list into the project.
 */

export interface ReadList {
  symbols: ListedSymbol[];
  /** What was not taken as it stands, with the row that a spreadsheet shows. */
  problems: { row: number; why: string }[];
  /** Why nothing can be taken from the file. */
  refused?: string;
}

const ACCESS: Record<string, NonNullable<ListedSymbol['access']>> = Object.fromEntries(Object.entries({
  read: ['read', 'r', 'ro', 'readonly'],
  write: ['write', 'w', 'wo', 'writeonly'],
  both: ['both', 'rw', 'wr', 'readwrite', 'writeread'],
}).flatMap(([as, all]) => all.map((x) => [x, as as NonNullable<ListedSymbol['access']>])));

/** Comma, semicolon or tab: the one that the heading row has most of. */
function separatorOf(text: string): string {
  const head = text.slice(0, (text.search(/[\r\n]/) + 1 || text.length + 1) - 1);
  const count = (s: string) => head.split(s).length - 1;
  return [',', ';', '\t'].reduce((best, s) => (count(s) > count(best) ? s : best));
}

export function readSymbols(text: string): ReadList {
  const plain = text.replace(/^\uFEFF/, '');
  const none = (refused: string): ReadList => ({ symbols: [], problems: [], refused });
  const { rows, open } = csvRows(plain, separatorOf(plain.trimStart()));
  if (open) return none(`A quotation mark in row ${open} is never closed.`);
  const at = rows.findIndex((r) => r.some((v) => v.trim() !== ''));
  const head = (rows[at] ?? []).map((v) => v.trim().toLowerCase());
  const [name, type, access] = ['name', 'type', 'access'].map((x) => head.indexOf(x));
  if (name < 0) return none('The first row has to hold the headings, with a column "name". "type" and "access" may follow.');
  const symbols: ListedSymbol[] = [];
  const problems: ReadList['problems'] = [];
  const seen = new Set<string>();
  rows.forEach((cells, i) => {
    if (i <= at || cells.every((v) => v.trim() === '')) return;
    const row = i + 1;
    const own = (cells[name] ?? '').trim();
    if (!own) return void problems.push({ row, why: 'It has no name, and is left out.' });
    if (seen.has(own)) return void problems.push({ row, why: `${own} is in the file already. The first one counts.` });
    seen.add(own);
    const x: ListedSymbol = { name: own };
    const said = (cells[type] ?? '').trim();
    if (said) x.type = said;
    const word = (cells[access] ?? '').trim();
    if (word) {
      const as = ACCESS[word.toLowerCase().replace(/[\s/_-]/g, '')];
      if (as) x.access = as;
      else problems.push({ row, why: `${own}: the access "${word}" is not known. It counts as not stated. Use read, write or both.` });
    }
    symbols.push(x);
  });
  return symbols.length ? { symbols, problems } : { ...none('The file has no name in it.'), problems };
}

/** A file name, never a folder path. */
export const fileName = (path: string): string => path.split(/[\\/]/).pop()!.trim() || 'list.csv';

export const symbolListOf = (p: Integration & { integrationNewer?: number }, target: string): SymbolList | undefined =>
  (p.integrationNewer === undefined ? p.symbolLists?.find((x) => x.id === target) : undefined);

const byName = once((list: SymbolList) => new Map(list.symbols.map((x) => [x.name, x])));

/** What the list has for a variable: the exact text first, and then without its array indices. */
export function listed(list: SymbolList, name: string): ListedSymbol | undefined {
  const all = byName(list);
  return all.get(name) ?? (name.includes('[') ? all.get(name.replace(/\[[^\]]*\]/g, '')) : undefined);
}

const SAME_TYPE: Record<string, string> = {
  float: 'float32', single: 'float32', real32: 'float32', f32: 'float32',
  double: 'float64', real64: 'float64', f64: 'float64',
  boolean: 'bool',
  ...Object.fromEntries([8, 16, 32, 64].flatMap((n) => [[`u${n}`, `uint${n}`], [`i${n}`, `int${n}`], [`sint${n}`, `int${n}`]])),
};
/** One way of writing a type: `REAL32`, `float` and `float32_t` are float32. */
const typeKey = (type: string): string => {
  const t = type.trim().toLowerCase().replace(/\s+/g, '').replace(/_t$/, '');
  return SAME_TYPE[t] ?? t;
};

export type SymbolCode = Extract<Code, 'name-not-listed' | 'name-read-only' | 'name-type-differs'>;
export interface Judged { code: SymbolCode; /** It follows "FCC-A, [Mach] in SIL". */ text: string }

/** "build_42.csv, read on 2026-12-26": the day as it was where the list was read, which all see alike. */
export const listWords = (list: SymbolList): string => `${list.file}, read on ${list.read.slice(0, 10)}`;

/**
 * What the list says against one variable. `names` are the one that is used now and, for a recorder, its earlier ones: one
 * of them in the list is enough. `written`: the adapter writes it, as the software receives the value.
 */
export function judge(list: SymbolList, names: string[], type: string | undefined, written: boolean): Judged[] {
  const name = names[0];
  if (!name?.trim()) return [];
  const found = names.map((x) => listed(list, x)).find(Boolean);
  if (!found) return [{ code: 'name-not-listed', text: `is named ${name}, which is not in the list of names (${listWords(list)}).` }];
  const out: Judged[] = [];
  if (written && found.access === 'read') out.push({ code: 'name-read-only', text: `is written to ${name}, which the list of names (${list.file}) says is read-only.` });
  const said = type?.trim();
  if (said && found.type && typeKey(said) !== typeKey(found.type)) out.push({ code: 'name-type-differs', text: `states the type ${said} for ${name}, and the list of names (${list.file}) says ${found.type}.` });
  return out;
}

/** Steps to make one text out of the other, or `over` where it takes that many or more. */
function distance(a: string, b: string, over: number): number {
  if (Math.abs(a.length - b.length) >= over) return over;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const d = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      next.push(d);
      if (d < least) least = d;
    }
    if (least >= over) return over;
    row = next;
  }
  return Math.min(row[b.length], over);
}

const lower = once((list: SymbolList) => list.symbols.map((x) => [x.name, x.name.toLowerCase()] as const));
const asked = once((_: SymbolList) => new Map<string, string[]>());
/**
 * Up to three names of the list that are nearest to this one, the nearest first. A name that would have to be changed in
 * more than half of its letters is none. Looked for when it is shown, and not for every variable at each version.
 */
export function closest(list: SymbolList, name: string): string[] {
  const known = asked(list);
  let own = known.get(name);
  if (own) return own;
  const wanted = name.toLowerCase();
  const best: { name: string; d: number }[] = [];
  let over = Math.max(3, Math.ceil(wanted.length / 2)) + 1;
  for (const [x, small] of lower(list)) {
    const d = distance(wanted, small, over);
    if (d >= over) continue;
    const at = best.findIndex((y) => y.d > d);
    best.splice(at < 0 ? best.length : at, 0, { name: x, d });
    if (best.length > 3) best.pop();
    if (best.length === 3) over = best[2].d;
  }
  known.set(name, (own = best.map((x) => x.name)));
  return own;
}

