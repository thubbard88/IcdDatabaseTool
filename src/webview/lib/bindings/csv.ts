import type { Project, Signal, SignalBinding, SoftwareMapping, Target } from '../../model/types';
import { toCsv } from '../csv';
import { deviceById, signalById } from '../lookup';
import { mappingFor } from '../sources';
import { atOdds, numbered, onlyPath, pathText, readMappings, withVariables, type Change, type Refused, type VariableWrite } from '../softwareCsv';
import { bindingsAt, signalBindingsOf, valueOf } from './bound';
import { allTargets, isBuiltIn, BUILT_IN_TARGETS } from './data';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding } from './edit';
import { pathsOfLru, pathsOfValue, placeRecords, type SignalPath, type ValuePaths } from './paths';
import { convert } from './resolve/convert';
import { idOf } from './resolve/values';
import { valueRows, type MappingField, type ValueRow } from './rows';

/**
 * The CSV of Signal bindings (docs/design/signal-bindings.md, section 12): a row for each binding of one LRU, with the
 * path it is for. `frame` and `port` find the row, and `bus` is for people. A column that is not in a file changes
 * nothing, and nothing that a file does not name is moved or removed. A row without `frame` is applied where there is
 * exactly one path. A file without a column `target` is one of an earlier version, and is read by lib/softwareCsv.ts.
 */

export const BINDING_HEADER = ['lru', 'signal_id', 'signal', 'source', 'bus', 'frame', 'port', 'target', 'field', 'path', 'type', 'unit', 'requirement', 'alternates'];

export type { Change, Refused };
export interface CsvRead {
  /** As it is when the file is applied: the one given, where nothing changes. */
  project: Project;
  changes: Change[];
  refused: Refused[];
}

/** What the column `bus` says of a name that is on no path. */
const NOT_ASSIGNED = 'not assigned';
const SET_ASIDE = 'set aside';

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

const bindingCells = (b: SignalBinding) => [b.path, b.type ?? '', b.unit ?? '', b.requirement ?? '', b.alternates?.join('; ') ?? ''];
const variableCells = (m: SoftwareMapping | undefined, sim: boolean) =>
  (sim ? [m?.simulation ?? '', '', '', '', ''] : [m?.variable ?? '', m?.type ?? '', m?.unit ?? '', m?.requirement ?? '', '']);

/**
 * The flight software variable for every path, so that it can be filled in; of the other targets what there is. After
 * them the names that are on no path: not assigned, or set aside.
 */
export function bindingsToCsv(p: Project, device: string): string {
  const rows = valueRows(p, device);
  const targets = allTargets(p).filter((t) => !t.retired);
  const lru = deviceById(p, device);
  const uid = lru ? idOf(lru) : device;
  const sources = new Map<string, string>();
  const lines: string[][] = [];
  for (const row of rows) {
    const value = valueOf(p, row);
    const source = sourceText(p, rows, row);
    if (value.subscriptionId !== undefined) sources.set(value.subscriptionId, source);
    for (const path of pathsOfValue(p, value)) {
      const line = (t: Target, cells: string[]) => lines.push([device, row.signal.id, row.signal.name, source, path.bus, path.frameId, path.port ?? '', t.key!, 'value', ...cells]);
      const variable = mappingFor(p, path);
      for (const t of targets) {
        if (t.id === FSW.id) line(t, variableCells(variable, false));
        else if (isBuiltIn(t.id)) { if (variable?.simulation) line(t, variableCells(variable, true)); }
        else { const b = bindingsAt(p, t.id, path)[0]; if (b) line(t, bindingCells(b)); }
      }
    }
  }
  const off = (record: SoftwareMapping | SignalBinding, t: Target, cells: string[]) => lines.push([
    device, record.signalId, signalById(p, record.signalId)?.name ?? '', record.subscriptionId === undefined ? '' : sources.get(record.subscriptionId) ?? record.subscriptionId,
    record.frameId === undefined ? NOT_ASSIGNED : SET_ASIDE, record.frameId ?? '', record.port ?? '', t.key!, 'value', ...cells,
  ]);
  for (const { record } of placeRecords(p, p.mappings).off) {
    if (record.device !== device) continue;
    for (const t of targets) {
      if (t.id === FSW.id) off(record, t, variableCells(record, false));
      else if (isBuiltIn(t.id) && record.simulation) off(record, t, variableCells(record, true));
    }
  }
  for (const { record } of placeRecords(p, signalBindingsOf(p)).off) {
    const t = targets.find((x) => x.id === record.target);
    if (record.device === uid && t && !isBuiltIn(t.id) && (record.field ?? 'value') === 'value') off(record, t, bindingCells(record));
  }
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
const kindOf = (t: Target) => (t.id === FSW.id ? 'fsw' : 'sim');

interface Row {
  row: number;
  /** By name. */
  lru: string;
  signal: Signal;
  source: string;
  target: Target;
  given: Given;
  /** None for a name that is on no path, which stays as it is. */
  path?: SignalPath;
  /** The records of its target that are there now. */
  variable?: SoftwareMapping;
  bindings: SignalBinding[];
  key: string;
  says: string;
}

const names = (text: string) => text.split(';').map((x) => x.trim()).filter(Boolean);
/** Whether a cell says what is stored. Blanks at either end are not a change. */
const says = (cell: string, stored: string) => cell === stored || cell === stored.trim();

/** What of a row is other than its record says, each with what it was. */
function differences(r: Row): { field: Field; was: string; now: string }[] {
  const stored = (f: Field) => {
    if (!isBuiltIn(r.target.id)) { const b = r.bindings[0]; return (f === 'alternates' ? b?.alternates?.join('; ') : b?.[f]) ?? ''; }
    const field = DESIGN[kindOf(r.target)][f];
    // Sorted out before: a target of the design has no other cells.
    return (field && r.variable?.[field]) ?? '';
  };
  return CELLS.flatMap((f) => {
    const given = r.given[f];
    if (given === undefined || (isBuiltIn(r.target.id) && !DESIGN[kindOf(r.target)][f])) return [];
    // The unit of the ICD is what a variable without a unit is in, so to state it changes nothing.
    if (r.target.id === FSW.id && f === 'unit' && !stored(f) && given === r.signal.unit) return [];
    const now = f === 'alternates' && !says(given, stored(f)) ? names(given).join('; ') : given;
    return says(now, stored(f)) ? [] : [{ field: f, was: stored(f), now }];
  });
}

function readBindings(p: Project, device: string, { head, body, open }: ReturnType<typeof numbered>): CsvRead {
  const none = (row: number, why: string): CsvRead => ({ project: p, changes: [], refused: [{ row, why }] });
  if (open !== undefined) return none(open, 'A quotation mark is opened here and never closed.');
  if (!head.includes('signal_id')) return none(1, 'The first row has to name the column signal_id.');

  const perLru = <T>(make: (lru: string) => T) => {
    const made = new Map<string, T>();
    return (lru: string): T => made.get(lru) ?? made.set(lru, make(lru)).get(lru)!;
  };
  /** The values of one LRU, by signal, each with what the column `source` says of it. */
  const valuesAt = perLru((lru) => {
    const rows = valueRows(p, lru);
    const out = new Map<string, (ValuePaths & { row: ValueRow; subscriptionId?: string; text: string })[]>();
    for (const row of rows) {
      const value = valueOf(p, row);
      const x = { row, subscriptionId: value.subscriptionId, text: sourceText(p, rows, row), value: valuesByKey(lru).get(keyOf(value))!, paths: pathsOfValue(p, value) };
      const so = out.get(row.signal.id);
      if (so) so.push(x); else out.set(row.signal.id, [x]);
    }
    return out;
  });
  const valuesByKey = perLru((lru) => new Map(pathsOfLru(p, lru).map((x) => [keyOf({ signalId: x.value.signal.id, subscriptionId: x.value.subscription }), x.value])));
  const offMappings = placeRecords(p, p.mappings).off.map((x) => x.record);
  const offBindings = placeRecords(p, signalBindingsOf(p)).off.map((x) => x.record).filter((b) => (b.field ?? 'value') === 'value');
  const targets = allTargets(p);
  const refused: Refused[] = [];

  /** What one row is for, or why that cannot be told. Nothing where it changes nothing wherever it is meant. */
  const read = (row: number, cells: string[]): Row | string | undefined => {
    const cell = (name: string) => (head.includes(name) ? cells[head.indexOf(name)] ?? '' : undefined);
    const lru = cell('lru')?.trim() || device;
    const at = deviceById(p, lru);
    if (!at) return `${lru} is not an LRU of this project.`;
    const signalId = cell('signal_id')!.trim();
    const key = cell('target')!.trim();
    const target = targets.find((t) => t.key!.toLowerCase() === key.toLowerCase());
    const source = cell('source')?.trim() ?? '';
    const [frame, port, bus] = ['frame', 'port', 'bus'].map((x) => cell(x)?.trim() ?? '');
    const all = valuesAt(at.id).get(signalId) ?? [];
    /** The names of this target for this signal at this LRU that are on no path. */
    const off = !target ? [] : isBuiltIn(target.id)
      ? offMappings.filter((m) => m.device === at.id && m.signalId === signalId)
      : offBindings.filter((b) => b.target === target.id && b.device === idOf(at) && b.signalId === signalId);
    if (!all.length && !off.length) return signalId ? `${at.id} neither sends nor receives ${signalId}.` : 'No signal_id.';
    if (!target) return key ? `No target has the key ${key}.` : 'No target.';
    if (target.retired) return `${target.name} is retired. Restore it to change its bindings.`;
    const field = cell('field')?.trim();
    if (field && field !== 'value') return `${field} is not a field that can be bound yet. Leave it empty, or write value.`;
    const given: Given = Object.fromEntries(CELLS.flatMap((f) => { const x = cell(f); return x === undefined ? [] : [[f, f === 'path' && !x.trim() ? '' : x]]; }));
    const signal = signalById(p, signalId)!;
    const made = (more: Pick<Row, 'path' | 'variable' | 'bindings' | 'key'>): Row =>
      ({ row, lru: at.id, signal, source, target, given, says: JSON.stringify(given), ...more });
    const sent = all.find((v) => v.subscriptionId === undefined);
    const received = all.filter((v) => v.subscriptionId !== undefined);
    const isSource = (v: (typeof all)[number]) => source === v.text || source === v.row.from || source === v.subscriptionId;
    const meant = source ? received.filter(isSource) : sent ? [sent] : received;
    const sourceOk = (subscriptionId: string | undefined) => (source
      ? source === subscriptionId || received.some((v) => v.subscriptionId === subscriptionId && isSource(v))
      : subscriptionId === undefined || !sent);
    const paths = meant.flatMap((v) => v.paths);
    const onPath = (path: SignalPath): Row | string => {
      if (bus && bus !== path.bus && bus !== NOT_ASSIGNED && bus !== SET_ASIDE) return `The frame ${path.frameId} is on ${path.bus}, and the row says ${bus}.`;
      return made({
        path, ...(isBuiltIn(target.id) ? { variable: mappingFor(p, path), bindings: [] } : { bindings: bindingsAt(p, target.id, path) }),
        key: JSON.stringify([path.key, target.id]),
      });
    };
    const offPath = (record: SoftwareMapping | SignalBinding): Row => made({
      ...('target' in record ? { bindings: [record] } : { variable: record, bindings: [] }),
      key: JSON.stringify([at.id, signalId, record.subscriptionId, record.frameId, record.port, target.id]),
    });

    if (frame) {
      const fit = paths.filter((x) => x.frameId === frame && (!port || x.port === port));
      if (fit.length === 1) return onPath(fit[0]);
      if (fit.length) return `${signalId} comes in the frame ${frame} at several ports. Say which: ${fit.map(pathText).join(' or ')}.`;
      const aside = off.find((x) => x.frameId === frame && (x.port ?? '') === port && sourceOk(x.subscriptionId));
      if (aside) return offPath(aside);
      return `${at.id} has no path of ${signalId} in the frame ${frame}${port ? ` at the port ${port}` : ''}${source ? ` from ${source}` : ''}. ${paths.length ? `Its paths: ${paths.map(pathText).join(' or ')}.` : 'It has no path there.'}`;
    }
    if (head.includes('frame') && bus === NOT_ASSIGNED) {
      const waiting = off.find((x) => x.frameId === undefined && sourceOk(x.subscriptionId));
      return waiting ? offPath(waiting) : `${target.name} has no name of ${signalId} at ${at.id} that is not assigned.`;
    }

    if (!meant.length || (!source && !sent && received.length > 1)) {
      const choices = received.map((v) => v.text).join(' or ');
      if (!source) return received.length ? `Does not say which source it is for: ${choices}.` : `${at.id} neither sends nor receives ${signalId} now.`;
      return `${at.id} does not receive ${signalId} from ${source}.`;
    }
    const narrowed = port ? meant.map((v) => ({ ...v, paths: v.paths.filter((x) => x.port === port) })) : meant;
    const found = onlyPath(p, narrowed);
    if (found.path) return onPath(found.path);
    // A row that says nothing, where there is no name, changes nothing wherever it is meant.
    if (Object.values(given).every((x) => !x) && !off.length && narrowed.every((v) => v.paths.every((x) => (isBuiltIn(target.id) ? !mappingFor(p, x) : !bindingsAt(p, target.id, x).length)))) return undefined;
    if (!found.choices.length) return `${signalId} has no path at ${at.id} yet: no frame carries it there.`;
    if (meant.length > 1) return `${source} sends it in ${meant.length} messages. Say which: ${meant.map((v) => v.text).join(' or ')}.`;
    return `${signalId} has several paths at ${at.id}, and the row does not say which: ${found.choices.join(' or ')}. Give the columns frame and port.`;
  };

  const rows: Row[] = [];
  for (const { row, cells } of body) {
    const r = read(row, cells);
    if (typeof r === 'string') refused.push({ row, why: r });
    else if (r) rows.push(r);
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

  const changes: Change[] = [];
  const writes: VariableWrite[] = [];
  const binding: { r: Row; fields: ReturnType<typeof differences> }[] = [];
  for (const r of one) {
    const no = (why: string) => refused.push({ row: r.row, why });
    if (isBuiltIn(r.target.id)) {
      const cells = DESIGN[kindOf(r.target)];
      // A unit that says what the ICD says is no harm; any other would be lost.
      const extra = CELLS.find((f) => !cells[f] && r.given[f] && !(f === 'unit' && r.given[f] === r.signal.unit));
      if (extra) { no(extra === 'unit' ? `The unit ${r.given.unit} is not that of the ICD, ${r.signal.unit || 'none'}. ${r.target.name} has no unit of its own.` : `${r.target.name} has no ${extra}.`); continue; }
    }
    const fields = differences(r);
    if (!fields.length) continue;
    if (!r.path) {
      const where = (r.variable ?? r.bindings[0]).frameId === undefined ? 'is not assigned' : 'is set aside';
      no(`This name ${where}, and a file leaves it as it is. Assign, move or remove it on the page.`);
      continue;
    }
    if (!isBuiltIn(r.target.id)) { binding.push({ r, fields }); continue; }
    const { signal } = r;
    const unit = fields.find((f) => f.field === 'unit')?.now;
    if (unit && unit !== signal.unit) {
      const wrong = signal.type !== 'float' && signal.type !== 'uint' ? `has no unit, and the row states ${unit}.`
        : convert(signal, { path: 'x', unit }, 'flight').problems.find((x) => x.code === 'unit-unknown' || x.code === 'unit-incompatible')?.text;
      if (wrong) { no(`${signal.name} ${wrong}`); continue; }
    }
    const cells = DESIGN[kindOf(r.target)];
    writes.push({ device: r.lru, signalId: signal.id, path: r.path, had: r.variable, change: Object.fromEntries(fields.map((f) => [cells[f.field], f.now])) });
    changes.push({ row: r.row, lru: r.lru, signalId: signal.id, source: r.source || undefined, target: r.target.name!, fields });
  }

  let project = withVariables(p, writes);
  for (const { r, fields } of binding) {
    const no = (why: string) => refused.push({ row: r.row, why });
    const [had, ...more] = r.bindings;
    if (more.length) { no(`${r.target.name} has ${r.bindings.length} bindings for this path, as after a Git merge. Remove all but one.`); continue; }
    const patch: Partial<SignalBinding> = Object.fromEntries(fields.map((f) => [f.field, f.field === 'alternates' ? names(f.now) : f.now || undefined]));
    const path = r.path!;
    const at = { ...(path.subscriptionId === undefined ? {} : { subscriptionId: path.subscriptionId }), frameId: path.frameId, ...(path.port === undefined ? {} : { port: path.port }) };
    let made;
    if (had && r.given.path === '') made = removeBinding(project, had.id);
    else {
      const bound = { ...(had ?? { path: '' }), ...patch };
      const { signal } = r;
      // The stated numbers would stay as they are, and be wrong for the new unit.
      if (had?.conversion && 'unit' in patch) { no(`A conversion is stated for ${had.unit || 'this binding'}. Change the unit on the page, where the conversion can be changed with it.`); continue; }
      if (bound.unit && (!had || 'unit' in patch)) {
        if (signal.type !== 'float' && signal.type !== 'uint') { no(`${signal.name} has no unit, and the row states ${bound.unit}.`); continue; }
        const wrong = convert(signal, bound, 'binding').problems.find((x) => x.code === 'unit-unknown' || x.code === 'unit-incompatible');
        if (wrong) { no(`${signal.name} ${wrong.text}`); continue; }
      }
      // One from before says its path from now on, which takes the place of `via`.
      made = had
        ? changeBinding(project, had.id, { ...patch, ...at, ...(had.frameId === undefined ? { via: undefined, unassigned: undefined } : {}) })
        : addBinding(project, { target: r.target.id, device: path.device, signalId: path.signalId, ...at, path: '', ...(isObserver(project, r.target.id) ? OBSERVED : {}), ...patch });
    }
    if (made.refused !== undefined) { no(made.refused); continue; }
    project = made.project;
    changes.push({ row: r.row, lru: r.lru, signalId: r.signal.id, source: r.source || undefined, target: r.target.name!, fields });
  }

  return { project, changes: changes.sort((a, b) => a.row - b.row), refused: refused.sort((a, b) => a.row - b.row) };
}

/** What tells the values of one LRU apart. */
const keyOf = (x: { signalId: string; subscriptionId?: string }) => JSON.stringify([x.signalId, x.subscriptionId]);
