import type { Project, Signal } from '../../../core/model/types';
import { changeSignals, stored, without, type Into, type SignalCells, type SignalKey } from '../../../core/editSignals';
import { plainName } from '../../../core/newSignal';
import { list, signalById } from '../../../core/routing';
import { sheetOf, type Column } from '../../../core/sheets/columns';
import { wordy } from '../../../core/sheets/cells';
import { cut, figure, NOTHING, oneUnit, UNEVEN, unevenOf } from '../descriptions/table/paste';
import type { Plan, PlanCell, PlanRow } from './plan';

/** The plan for values of many signals: one value for all of them, or a table from a spreadsheet. */

export const FIELDS: { key: SignalKey; label: string; unit?: string }[] = [
  { key: 'rateHz', label: 'Required rate', unit: 'Hz' }, { key: 'latencyMs', label: 'Specified delay', unit: 'ms' }, { key: 'endToEndMs', label: 'End-to-end limit', unit: 'ms' },
  { key: 'min', label: 'Minimum' }, { key: 'max', label: 'Maximum' }, { key: 'resolution', label: 'Resolution' }, { key: 'accuracy', label: 'Accuracy' },
  { key: 'unit', label: 'Unit' }, { key: 'description', label: 'Description' },
];
const keyOf = (c: PlanCell) => FIELDS.find((x) => x.label === c.column)?.key;
const fieldOf = (key: SignalKey) => FIELDS.find((x) => x.key === key)!;

/**
 * A figure as it was typed or pasted, for a value in `want`. One in another unit is refused, as nothing is converted.
 * `said` is the unit in the heading of its column. Undefined where the cell says nothing.
 */
export function readFigure(text: string, want: string | undefined, said = ''): { value: string } | { problem: string } | undefined {
  if (!text.trim() || NOTHING.test(text.trim())) return undefined;
  const got = figure(text);
  if (!got) return { problem: `“${text.trim()}” is not one number. Write it with a point and without commas.` };
  const unit = got.unit || said;
  if (unit && !want) return { problem: `It is in ${unit}, and the signal has no unit.` };
  if (unit && !oneUnit(unit, want!)) return { problem: `It is in ${unit}, and this value is in ${want}. Nothing is converted.` };
  return { value: got.n };
}

/** A value for one field of a signal. `unit` is that of the signal after the edit. */
function readValue(s: Signal, key: SignalKey, text: string, unit: string | undefined, said?: string): { value: string } | { problem: string } | undefined {
  if (key === 'description') return text.trim() ? { value: text.trim() } : undefined;
  if (key !== 'unit') return key === 'rateHz' && s.onChange && /^on change$/i.test(text.trim()) ? undefined : readFigure(text, fieldOf(key).unit ?? unit, said);
  if (!text.trim() || NOTHING.test(text.trim())) return undefined;
  if (!s.unit) return { value: text.trim() };
  return oneUnit(text, s.unit) ? undefined : { problem: `The signal is in ${s.unit}. Its figures would mean something else in ${text.trim()}, so its unit is changed on its own page.` };
}

export interface SignalEntry {
  key: string;
  /** Absent where the row names no signal. */
  id?: string;
  name: string;
  cells: SignalCells;
  /** Why the row as a whole cannot be read. */
  problem?: string;
}

const INAPPLICABLE: Record<string, string> = { 'On change': 'It is sent on change, so it has no rate.', 'Not a number': 'Its values are not numbers, so it has none.' };

/** `heads`: the unit in the heading of a column. Nothing is changed while any row is invalid. */
export function planSignals(p: Project, entries: SignalEntry[], { heads = {}, hidden, notes = [], into }: { heads?: Partial<Record<SignalKey, string>>; hidden?: ReadonlySet<string>; notes?: string[]; /** Where the change of a signal goes that a released message has. */ into?: Into } = {}): Plan {
  const edits = new Map<string, SignalCells>();
  const read = entries.map((e): { row: PlanRow; id?: string } => {
    const s = e.id === undefined ? undefined : signalById(p, e.id);
    const row: PlanRow = { key: e.key, name: e.name, cells: [], ...(e.id !== undefined && hidden?.has(e.id) ? { hidden: true } : {}) };
    if (e.problem || !s) return { row: { ...row, cells: [{ column: '', before: '', after: '', problem: e.problem ?? 'The signal is no longer in this project.' }] } };
    if (s.retiredBy) return { row: { ...row, readOnly: 'It is retired.' } };
    const typed = Object.entries(e.cells) as [SignalKey, string][];
    const cannot = typed.map(([k]) => without(s, k));
    if (typed.length && cannot.every(Boolean)) return { row: { ...row, readOnly: INAPPLICABLE[cannot[0]!] } };
    const newUnit = typed.find(([k]) => k === 'unit')?.[1].trim();
    const unit = s.unit || (newUnit && !NOTHING.test(newUnit) ? newUnit : undefined);
    const take: SignalCells = {};
    for (const [k, text] of typed) {
      const before = stored(s, k);
      const got = readValue(s, k, text, unit, heads[k]);
      const no = without(s, k);
      const cell: PlanCell = { column: fieldOf(k).label, before, after: before, ...(k === 'unit' || k === 'description' ? {} : { unit: fieldOf(k).unit ?? unit }) };
      if (got && 'value' in got && !no) {
        // 0.50 and 0.5 are one value.
        const alike = got.value === before || (k !== 'description' && k !== 'unit' && before !== '' && Number(got.value) === Number(before));
        if (!alike) take[k] = cell.after = got.value;
      } else if (got) Object.assign(cell, { after: text.trim(), problem: no ? INAPPLICABLE[no] : 'problem' in got ? got.problem : undefined });
      row.cells.push(cell);
    }
    if (!row.cells.some((c) => c.problem)) edits.set(s.id, take);
    return { row, id: s.id };
  });
  const { project, outcomes, released } = changeSignals(p, edits, { into });
  const rows = read.map(({ row, id }): PlanRow => {
    const o = id === undefined || !edits.has(id) ? undefined : outcomes.get(id);
    if (!o) return row;
    if (o.closed) return { ...row, readOnly: o.closed };
    if (o.problems) {
      const left = { ...o.problems };
      const cells = row.cells.map((c) => { const k = keyOf(c)!; const problem = left[k]; delete left[k]; return problem ? { ...c, problem } : c; });
      const [k, other] = Object.entries(left)[0] ?? [];
      return { ...row, cells: other ? [...cells, { column: FIELDS.find((x) => x.key === k)?.label ?? '', before: '', after: '', problem: other }] : cells };
    }
    if (!o.way) return row;
    const [was, now] = [signalById(p, id!)!, signalById(project, o.newId ?? id!)!];
    // As it is stored: 500.0 is 500.
    const cells = row.cells.map((c) => { const k = keyOf(c); return c.after === c.before || !k ? c : { ...c, after: stored(now, k) }; });
    // A range in words has no box of its own, and goes when figures take its place.
    if (was.range && was.range !== now.range && was.min === undefined && was.max === undefined) cells.push({ column: 'Range', before: was.range, after: now.range ?? '' });
    return { ...row, cells, note: o.into ? `${o.newId} is made for ${list(o.into)}` : o.way === 'replace' ? `Committed, so ${o.newId} replaces it` : 'Edited in place' };
  });
  const retired = rows.filter((r, i) => { const o = outcomes.get(read[i].id ?? ''); return !r.readOnly && o?.way === 'replace' && !o.into; }).length;
  if (retired) notes = [...notes, `${retired === 1 ? '1 signal is' : `${retired} signals are`} committed. A new signal takes the place of ${retired === 1 ? 'it' : 'each'}, and the old one is retired.`];
  return { ...(released ? { released } : {}), project: rows.some((r) => !r.readOnly && r.cells.some((c) => c.problem)) ? p : project, rows, notes };
}

export type PasteColumn = SignalKey | 'id' | 'name' | 'skip';
export const PASTE_COLUMNS: [PasteColumn, string][] = [['skip', 'Not used'], ['id', 'Signal ID'], ['name', 'Signal name'], ...FIELDS.map((x): [PasteColumn, string] => [x.key, x.unit ? `${x.label} (${x.unit})` : x.label])];

export interface PastedTable {
  heading?: string[];
  columns: PasteColumn[];
  /** The unit in the heading of a column. */
  heads: Partial<Record<SignalKey, string>>;
  rows: string[][];
  /** Lines with more or fewer cells than the others, where only blanks part them: a value may be under the wrong heading. */
  uneven: ReadonlySet<number>;
}

const parted = (h: string) => { const m = /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/.exec(h.trim()); return m?.[1] ? { name: m[1], unit: m[2].trim() } : { name: h.trim(), unit: '' }; };
const word = (x: string) => wordy(x).replace(/[.:*]+$/, '');
/** The names that the workbook import knows for a column, and those on screen here. A period is no rate, so it is not taken for one. */
const NAMES = new Map<string, PasteColumn>(PASTE_COLUMNS.slice(1).flatMap(([key, label]) => {
  const c: Column | undefined = sheetOf('signals').columns.find((x) => x.key === key);
  return [label, ...(c ? [c.heading, ...(c.names ?? [])] : [])].filter((x) => !/period/i.test(x)).map((x) => [word(parted(x).name), key] as const);
}));

const byName = (p: Project) => {
  const out = new Map<string, Signal[]>();
  for (const s of p.signals) if (!s.retiredBy) { const k = plainName(s.name).toLowerCase(); const had = out.get(k); if (had) had.push(s); else out.set(k, [s]); }
  return out;
};

/** What was pasted, with what each column is: by its heading, else the first column that names signals. `mapped` is what a person chose instead. */
export function readSignals(p: Project, text: string, mapped: Record<number, PasteColumn> = {}): PastedTable {
  const { rows: all, loose } = cut(text);
  if (!all.length) return { columns: [], heads: {}, rows: [], uneven: new Set() };
  const names = byName(p);
  const known = (x = '') => !!signalById(p, x.trim()) || names.has(plainName(x).toLowerCase());
  const named = all[0].map((h) => NAMES.get(word(parted(h).name)));
  const heading = named.some(Boolean) && !all[0].some(known) ? all[0] : undefined;
  const rows = heading ? all.slice(1) : all;
  const wide = Math.max(...all.map((r) => r.length));
  const taken = new Set<PasteColumn>();
  const guessed = Array.from({ length: wide }, (_, i): PasteColumn => {
    const k = heading ? named[i] ?? 'skip' : !taken.has('name') && !taken.has('id') && rows.some((r) => known(r[i])) ? (rows.some((r) => signalById(p, (r[i] ?? '').trim())) ? 'id' : 'name') : 'skip';
    if (taken.has(k)) return 'skip';
    if (k !== 'skip') taken.add(k);
    return k;
  });
  // A column that a person chose is read from there and from nowhere else.
  const chosen = new Set(Object.values(mapped));
  const columns = guessed.map((k, i) => mapped[i] ?? (chosen.has(k) ? 'skip' : k));
  const heads = Object.fromEntries(columns.flatMap((k, i) => { const u = heading && k !== 'skip' && k !== 'id' && k !== 'name' ? parted(heading[i] ?? '').unit : ''; return u ? [[k, u]] : []; }));
  return { ...(heading ? { heading } : {}), columns, heads, rows, uneven: new Set(loose ? unevenOf(rows, heading) : []) };
}

/** One entry for each pasted row. `within` limits it to some signals, with what to say of another. */
export function pastedSignals(p: Project, t: PastedTable, within?: { ids: ReadonlySet<string>; where: string }): SignalEntry[] {
  const names = byName(p);
  const at = (k: PasteColumn) => t.columns.indexOf(k);
  const [id, name] = [at('id'), at('name')];
  const used = t.columns.flatMap((k, i) => (k === 'skip' || k === 'id' || k === 'name' ? [] : [[k, i] as const]));
  const seen = new Set<string>();
  return t.rows.map((r, i): SignalEntry => {
    const [saidId, saidName] = [(r[id] ?? '').trim(), (r[name] ?? '').trim()];
    const hits = names.get(plainName(saidName).toLowerCase()) ?? [];
    const s = saidId ? signalById(p, saidId) : hits.length === 1 ? hits[0] : undefined;
    const entry = { key: `line ${i + 1}`, name: s?.name ?? (saidId || saidName || `Row ${i + 1}`), cells: Object.fromEntries(used.map(([k, c]) => [k, r[c] ?? ''])) };
    const no = (problem: string) => ({ ...entry, problem });
    if (t.uneven.has(i)) return no(UNEVEN);
    if (id < 0 && name < 0) return no('No column says which signal the row is for.');
    if (!s) return no(hits.length > 1 ? 'Several signals have this name. Paste the column with their IDs too.' : saidId || saidName ? 'No signal has this ID or name.' : 'The row names no signal.');
    if (saidId && saidName && plainName(s.name).toLowerCase() !== plainName(saidName).toLowerCase()) return no(`${saidId} is ${s.name}, and the row says ${saidName}.`);
    if (seen.has(s.id)) return no('It is in the table twice.');
    seen.add(s.id);
    if (within && !within.ids.has(s.id)) return no(within.where);
    return { ...entry, id: s.id };
  });
}
