import type { ListedSymbol, SymbolList } from '../../../core/model/types';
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

const ACCESS = new Map(Object.entries({
  read: ['read', 'r', 'ro', 'readonly'],
  write: ['write', 'w', 'wo', 'writeonly'],
  both: ['both', 'rw', 'wr', 'readwrite', 'writeread'],
}).flatMap(([as, all]) => all.map((x) => [x, as as NonNullable<ListedSymbol['access']>] as const)));

/** Comma, semicolon or tab: the one that the heading row has most of. */
function separatorOf(text: string): string {
  const head = text.slice(0, (text.search(/[\r\n]/) + 1 || text.length + 1) - 1);
  const count = (s: string) => head.split(s).length - 1;
  return [',', ';', '\t'].reduce((best, s) => (count(s) > count(best) ? s : best));
}

/** 50 000 names are about 3 MB. What is far larger is some other file. */
export const MAX_LIST_BYTES = 20 * 1024 * 1024;
/** What is in no name: control characters, and the sign that stands for a letter which is not UTF-8. */
const ODD = /[\u0000-\u001f\u007f\ufffd]/;

export function readSymbols(text: string): ReadList {
  const plain = text.replace(/^\uFEFF/, '');
  const none = (refused: string): ReadList => ({ symbols: [], problems: [], refused });
  if (plain.includes('\0')) return none('It is not a text in UTF-8. Save it as a CSV file in UTF-8.');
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
    if (ODD.test(own)) return void problems.push({ row, why: 'Its name holds a character that no name has, as in a file that is not in UTF-8. It is left out.' });
    if (seen.has(own)) return void problems.push({ row, why: `${own} is in the file already. The first one counts.` });
    seen.add(own);
    const x: ListedSymbol = { name: own };
    const said = (cells[type] ?? '').trim();
    if (said && !ODD.test(said)) x.type = said;
    const word = (cells[access] ?? '').trim();
    if (word) {
      const as = ACCESS.get(word.toLowerCase().replace(/[\s/_-]/g, ''));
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

/** By name, and what the names are parts of: `adc` and `adc.bus` of `adc.bus[2]`. */
const indexOf = once((list: SymbolList) => {
  const names = new Map<string, ListedSymbol>();
  const parents = new Set<string>();
  for (const x of list.symbols) {
    // After a Git merge one can be there twice. The first counts, as in a file that is read.
    if (!names.has(x.name)) names.set(x.name, x);
    for (const at of x.name.matchAll(/[.[]/g)) if (at.index) parents.add(x.name.slice(0, at.index));
  }
  return { names, parents };
});

const INDEX = /\[[^\]]*\]/g;
/** The name as it is, then without some of its array indices, and then without any. */
function formsOf(name: string): string[] {
  const at = [...name.matchAll(INDEX)];
  if (!at.length) return [name];
  const none = name.replace(INDEX, '');
  if (at.length > 4) return [name, none];
  const less = at.flatMap((m) => formsOf(name.slice(0, m.index) + name.slice(m.index + m[0].length)));
  return [...new Set([name, ...less.sort((a, b) => b.length - a.length)])];
}

/**
 * What the list has for a variable: the exact text first, and then without array indices. A list that names a structure or
 * an array and not what is in it, or the other way round, cannot say more of the variable than that: it has the name alone.
 */
export function listed(list: SymbolList, name: string): ListedSymbol | undefined {
  const { names, parents } = indexOf(list);
  const exact = names.get(name);
  if (exact) return exact;
  const forms = formsOf(name);
  for (const form of forms.slice(1)) {
    const x = names.get(form);
    // The type of an element of `float32[8]` is float32.
    if (x) return { ...x, ...(x.type ? { type: x.type.replace(INDEX, '') } : {}) };
  }
  if (forms.some((x) => parents.has(x))) return { name };
  const inside = forms.some((form) => [...form.matchAll(/\./g)].some(({ index }) => {
    const whole = names.get(form.slice(0, index));
    return whole && !parents.has(whole.name) && !(whole.type && basic(whole.type));
  }));
  return inside ? { name } : undefined;
}

const BASIC = new Map<string, string>([
  ['float', 'float32'], ['single', 'float32'], ['real32', 'float32'], ['f32', 'float32'], ['float32', 'float32'],
  ['double', 'float64'], ['real64', 'float64'], ['f64', 'float64'], ['float64', 'float64'], ['boolean', 'bool'], ['bool', 'bool'],
  ...[8, 16, 32, 64].flatMap((n) => [[`uint${n}`, `uint${n}`], [`u${n}`, `uint${n}`], [`int${n}`, `int${n}`], [`i${n}`, `int${n}`], [`sint${n}`, `int${n}`]] as [string, string][]),
]);
/** The basic type that a text means: `REAL32`, `float` and `float32_t` are float32. Nothing for a name that only the software knows, such as `AirSpeed_T`. */
const basic = (type: string): string | undefined => BASIC.get(type.trim().toLowerCase().replace(/\s+/g, '').replace(/_t$/, ''));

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
  const found = names.map((x) => listed(list, x.trim())).find(Boolean);
  if (!found) return [{ code: 'name-not-listed', text: `is named ${name}, which is not in the list of names (${listWords(list)}).` }];
  const out: Judged[] = [];
  if (written && found.access === 'read') out.push({ code: 'name-read-only', text: `is written to ${name}, which the list of names (${list.file}) says is read-only.` });
  const said = type?.trim();
  const [own, other] = [said && basic(said), found.type && basic(found.type)];
  if (own && other && own !== other) out.push({ code: 'name-type-differs', text: `states the type ${said} for ${name}, and the list of names (${list.file}) says ${found.type}.` });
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

