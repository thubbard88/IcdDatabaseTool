import type { Project, SignalBinding, Target } from '../../model/types';
import { toCsv } from '../csv';
import { deviceById } from '../lookup';
import { atOdds, numbered, readMappings, type Change, type Refused } from '../softwareCsv';
import { bindingsOf, valueOf } from './bound';
import { allTargets, isBuiltIn, BUILT_IN_TARGETS } from './data';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding } from './edit';
import { convert } from './resolve/convert';
import { valueRows, withMapping, type MappingField, type ValueRow } from './rows';

/**
 * The CSV of Signal bindings (docs/design/signal-bindings.md, section 12): a row for each binding of one LRU. A column
 * that is not in a file changes nothing, and nothing that a file does not name is moved or removed. A file without a
 * column `target` is one of an earlier version, and is read by lib/softwareCsv.ts.
 */

export const BINDING_HEADER = ['lru', 'signal_id', 'signal', 'source', 'target', 'field', 'path', 'type', 'unit', 'requirement', 'alternates'];

export type { Change, Refused };
export interface CsvRead {
  /** As it is when the file is applied: the one given, where nothing changes. */
  project: Project;
  changes: Change[];
  refused: Refused[];
}

const [FSW] = BUILT_IN_TARGETS;

/**
 * What the column `source` says of a value: nothing for one that is sent, else who sends it, or the ID of the
 * subscription where the LRU gets the signal from that sender in two messages.
 */
function sourceText(p: Project, rows: ValueRow[], row: ValueRow): string {
  if (row.role === 'Sends') return '';
  const alike = rows.filter((r) => r.signal.id === row.signal.id && r.from === row.from);
  return alike.length > 1 ? valueOf(p, row).subscriptionId! : row.from!;
}

/** The flight software variable for every value, so that it can be filled in; of the other targets what there is. */
export function bindingsToCsv(p: Project, device: string): string {
  const rows = valueRows(p, device);
  const targets = allTargets(p).filter((t) => !t.retired);
  const lines = rows.flatMap((row) => targets.flatMap((t) => {
    const source = sourceText(p, rows, row);
    const line = (path: string, type = '', unit = '', requirement = '', alternates = '') =>
      [[device, row.signal.id, row.signal.name, source, t.key!, 'value', path, type, unit, requirement, alternates]];
    if (t.id === FSW.id) return line(row.mapping?.variable ?? '', row.mapping?.type, row.mapping?.unit, row.mapping?.requirement);
    if (isBuiltIn(t.id)) return row.mapping?.simulation ? line(row.mapping.simulation) : [];
    const b = bindingsOf(p, t.id, row)[0];
    return b ? line(b.path, b.type, b.unit, b.requirement, b.alternates?.join('; ')) : [];
  }));
  return toCsv([BINDING_HEADER, ...lines], { end: '\n' });
}

export function readCsv(p: Project, device: string, text: string): CsvRead {
  const file = numbered(text);
  if (file.head.includes('target')) return readBindings(p, device, file);
  const r = readMappings(p, device, text);
  return { project: r.mappings === p.mappings ? p : { ...p, mappings: r.mappings }, changes: r.changes, refused: r.refused };
}

const CELLS = ['path', 'type', 'unit', 'requirement', 'alternates'] as const;
type Field = (typeof CELLS)[number];
type Given = Partial<Record<Field, string>>;

/** The cells of the two targets that are in the design, as fields of a software mapping. */
const DESIGN: Record<'fsw' | 'sim', Partial<Record<Field, MappingField>>> = {
  fsw: { path: 'variable', type: 'type', unit: 'unit', requirement: 'requirement' },
  sim: { path: 'simulation' },
};

interface Row { row: number; lru: string; value: ValueRow; source: string; target: Target; given: Given; key: string; says: string }

const names = (text: string) => text.split(';').map((x) => x.trim()).filter(Boolean);

function readBindings(p: Project, device: string, { head, body, open }: ReturnType<typeof numbered>): CsvRead {
  const none = (row: number, why: string): CsvRead => ({ project: p, changes: [], refused: [{ row, why }] });
  if (open !== undefined) return none(open, 'A quotation mark is opened here and never closed.');
  if (!head.includes('signal_id')) return none(1, 'The first row has to name the column signal_id.');

  const rowsOf = new Map<string, ValueRow[]>();
  const valuesOf = (lru: string) => rowsOf.get(lru) ?? rowsOf.set(lru, valueRows(p, lru)).get(lru)!;
  const targets = allTargets(p);
  const refused: Refused[] = [];

  /** What one row is for, or why that cannot be told. */
  const read = (row: number, cells: string[]): Row | string => {
    const cell = (name: string) => (head.includes(name) ? cells[head.indexOf(name)] ?? '' : undefined);
    const lru = cell('lru')?.trim() || device;
    const at = deviceById(p, lru);
    if (!at) return `${lru} is not an LRU of this project.`;
    const signalId = cell('signal_id')!.trim();
    const all = valuesOf(at.id);
    const of = all.filter((v) => v.signal.id === signalId);
    if (!of.length) return signalId ? `${at.id} neither sends nor receives ${signalId}.` : 'No signal_id.';
    const key = cell('target')!.trim();
    const target = targets.find((t) => t.key!.toLowerCase() === key.toLowerCase());
    if (!target) return key ? `No target has the key ${key}.` : 'No target.';
    if (target.retired) return `${target.name} is retired. Restore it to change its bindings.`;
    const field = cell('field')?.trim();
    if (field && field !== 'value') return `${field} is not a field that can be bound yet. Leave it empty, or write value.`;
    const source = cell('source')?.trim() ?? '';
    const received = of.filter((v) => v.role === 'Receives');
    const sent = of.find((v) => v.role === 'Sends');
    const meant = source
      ? received.filter((v) => v.from === source || valueOf(p, v).subscriptionId === source)
      : sent ? [sent] : received;
    if (meant.length !== 1) {
      const choices = received.map((v) => sourceText(p, all, v)).join(' or ');
      if (!source) return `Does not say which source it is for: ${choices}.`;
      return meant.length ? `${source} sends it in ${meant.length} messages. Say which: ${choices}.` : `${at.id} does not receive ${signalId} from ${source}.`;
    }
    const given: Given = Object.fromEntries(CELLS.flatMap((f) => { const x = cell(f); return x === undefined ? [] : [[f, f === 'path' ? (x.trim() ? x : '') : x.trim()]]; }));
    return { row, lru: at.id, value: meant[0], source, target, given, key: JSON.stringify([meant[0].key, target.id]), says: JSON.stringify(given) };
  };

  const rows: Row[] = [];
  for (const { row, cells } of body) {
    const r = read(row, cells);
    if (typeof r === 'string') refused.push({ row, why: r });
    else rows.push(r);
  }
  const twice = atOdds(rows);
  const first = new Map<string, number>();
  const one = rows.filter((r) => {
    const earlier = first.get(r.key);
    if (earlier === undefined) first.set(r.key, r.row);
    const why = twice.get(r.row) ?? (earlier === undefined ? undefined : `A duplicate of row ${earlier}.`);
    if (why) refused.push({ row: r.row, why });
    return !why;
  });

  /* ---------- The two targets of the design ---------- */

  const design = one.filter((r) => isBuiltIn(r.target.id));
  const kind = (r: Row) => (r.target.id === FSW.id ? 'fsw' : 'sim');
  const stored = (project: Project, value: ValueRow) => valueRows(project, value.device).find((v) => v.key === value.key)!.mapping;
  const sound = design.filter((r) => {
    const fields = DESIGN[kind(r)];
    // A unit that says what the ICD says is no harm; any other would be lost.
    const extra = CELLS.find((f) => !fields[f] && r.given[f] && !(f === 'unit' && r.given[f] === r.value.signal.unit));
    if (extra) {
      refused.push({ row: r.row, why: extra === 'unit' ? `The unit ${r.given.unit} is not that of the ICD, ${r.value.signal.unit || 'none'}. ${r.target.name} has no unit of its own.` : `${r.target.name} has no ${extra}.` });
    }
    if (extra) return false;
    const { signal } = r.value;
    if (fields.unit && r.given.unit && r.given.unit !== signal.unit) {
      const wrong = signal.type !== 'float' && signal.type !== 'uint' ? `has no unit, and the row states ${r.given.unit}.`
        : convert(signal, { path: 'x', unit: r.given.unit }, 'flight').problems.find((x) => x.code === 'unit-unknown' || x.code === 'unit-incompatible')?.text;
      if (wrong) { refused.push({ row: r.row, why: `${signal.name} ${wrong}` }); return false; }
    }
    return true;
  });
  /** What a row says otherwise than the design does now. */
  const differs = (project: Project, r: Row) => {
    const now = stored(project, r.value);
    return Object.entries(DESIGN[kind(r)]).flatMap(([cell, field]) => {
      const next = r.given[cell as Field];
      // The unit of the ICD is what a variable without a unit is in, so to state it changes nothing.
      if (field === 'unit' && !now?.unit && next === r.value.signal.unit) return [];
      return next === undefined || next === (now?.[field] ?? '') ? [] : [{ cell, field, was: now?.[field] ?? '', now: next }];
    });
  };
  let changed = sound.map((r) => ({ r, fields: differs(p, r) })).filter((x) => x.fields.length);
  let project = p;
  for (;;) {
    project = changed.reduce((made, { r, fields }) => fields.reduce((q, f) => withMapping(q, r.value, f.field, f.now), made), p);
    // Several values can share one variable. Every row of the file has to read back as it was written.
    const lost = sound.filter((r) => differs(project, r).length);
    const at = (r: Row) => JSON.stringify([r.lru, r.value.signal.id, r.target.id]);
    const where = new Set(lost.map(at));
    const bad = changed.filter(({ r }) => where.has(at(r)));
    if (!bad.length) break;
    for (const { r } of bad) refused.push({ row: r.row, why: `This value shares its ${r.target.name} name with another value of ${r.value.signal.name}, for which the file says something else.` });
    changed = changed.filter((x) => !bad.includes(x));
  }
  const changes: Change[] = changed.map(({ r, fields }) => ({
    row: r.row, lru: r.lru, signalId: r.value.signal.id, source: r.source || undefined, target: r.target.name!, fields: fields.map((f) => ({ field: f.cell, was: f.was, now: f.now })),
  }));

  /* ---------- Signal bindings ---------- */

  for (const r of one.filter((x) => !isBuiltIn(x.target.id))) {
    const all = bindingsOf(p, r.target.id, r.value);
    const had = all[0];
    const now = (f: Field) => (f === 'alternates' ? had?.alternates?.join('; ') ?? '' : had?.[f] ?? '');
    const next = (f: Field) => (f === 'alternates' ? names(r.given[f]!).join('; ') : r.given[f]!);
    const fields = CELLS.flatMap((f) => (r.given[f] === undefined || next(f) === now(f) ? [] : [{ field: f, was: now(f), now: next(f) }]));
    if (!fields.length) continue;
    const no = (why: string) => refused.push({ row: r.row, why });
    if (all.length > 1) { no(`${r.target.name} has ${all.length} bindings for this value, as after a Git merge. Remove all but one.`); continue; }
    const patch: Partial<SignalBinding> = Object.fromEntries(fields.map((f) => [f.field, f.field === 'alternates' ? names(f.now) : f.now || undefined]));
    let made;
    if (had && r.given.path === '') made = removeBinding(project, had.id);
    else {
      const bound = { ...(had ?? { path: '' }), ...patch };
      const { signal } = r.value;
      // The stated numbers would stay as they are, and be wrong for the new unit.
      if (had?.conversion && 'unit' in patch) { no(`A conversion is stated for ${had.unit || 'this binding'}. Change the unit on the page, where the conversion can be changed with it.`); continue; }
      if (bound.unit && (!had || 'unit' in patch)) {
        if (signal.type !== 'float' && signal.type !== 'uint') { no(`${signal.name} has no unit, and the row states ${bound.unit}.`); continue; }
        const wrong = convert(signal, bound, 'binding').problems.find((x) => x.code === 'unit-unknown' || x.code === 'unit-incompatible');
        if (wrong) { no(`${signal.name} ${wrong.text}`); continue; }
      }
      made = had ? changeBinding(project, had.id, patch) : addBinding(project, { target: r.target.id, ...valueOf(p, r.value), path: '', ...(isObserver(project, r.target.id) ? OBSERVED : {}), ...patch });
    }
    if (made.refused !== undefined) { no(made.refused); continue; }
    project = made.project;
    changes.push({ row: r.row, lru: r.lru, signalId: r.value.signal.id, source: r.source || undefined, target: r.target.name!, fields });
  }

  return { project, changes: changes.sort((a, b) => a.row - b.row), refused: refused.sort((a, b) => a.row - b.row) };
}
