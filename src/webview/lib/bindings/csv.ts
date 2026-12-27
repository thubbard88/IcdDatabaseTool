import type { Project, Signal, SignalBinding, SoftwareMapping, Target } from '../../../core/model/types';
import { toCsv } from '../csv';
import { deviceById, signalById } from '../lookup';
import { mappingFor } from '../sources';
import { atOdds, NOT_ASSIGNED, notAssignedNote, numbered, onlyPath, pathForFile, readMappings, setAsideNote, withVariables, type Change, type NoPath, type Refused, type VariableWrite } from '../softwareCsv';
import { bindingsAt, signalBindingsOf, valueOf } from './bound';
import { allTargets, isBuiltIn, BUILT_IN_TARGETS } from './data';
import { discreteLines, isDiscreteId, readDiscretes } from './discreteCsv';
import { addBinding, changeBinding, isObserver, OBSERVED, removeBinding } from './edit';
import { givenPortIds } from './fixPaths';
import { pathsOfLru, pathsOfValue, placeRecords, type SignalPath, type ValuePaths } from './paths';
import { nameWhere, pathText } from './pathText';
import { signalNow } from './successor';
import { convert, wrongUnit } from './resolve/convert';
import { idOf } from './resolve/values';
import { valueRows, type MappingField, type ValueRow } from './rows';
import { signalVariables } from '../discreteVariables';

/**
 * The CSV of Signal bindings (docs/design/signal-bindings.md, section 12): a row for each binding of one LRU, with the
 * path it is for. `frame` and `port` find the row, and `bus` is for people. A column that is not in a file changes
 * nothing, and nothing that a file does not name is moved or removed. A row without `frame` is applied where there is
 * exactly one path. A name that is marked as not assigned says so in `bus`, and one that is set aside has its frame and
 * port: both can be made anew from a file. A file without a column `target` is one of an earlier version, and is read by lib/softwareCsv.ts.
 */

export const BINDING_HEADER = ['lru', 'signal_id', 'signal', 'source', 'bus', 'frame', 'port', 'target', 'field', 'path', 'type', 'unit', 'requirement', 'alternates'];

export type { Change, Refused };
export interface CsvRead {
  /** As it is when the file is applied: the one given, where nothing changes. */
  project: Project;
  changes: Change[];
  refused: Refused[];
  /** What the preview says beside the rows. */
  note?: string;
}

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
export const bindingsToCsv = (p: Project, device: string): string => toCsv([BINDING_HEADER, ...linesOf(p, device)], { end: '\n' });
/** The same for one endpoint, at every LRU. Each LRU reads its own rows of it. */
export const endpointToCsv = (p: Project, target: string): string => toCsv([BINDING_HEADER, ...p.devices.flatMap((d) => linesOf(p, d.id, target))], { end: '\n' });

/** @param only the ID of a target, for its rows alone. */
function linesOf(p: Project, device: string, only?: string): string[][] {
  const rows = valueRows(p, device);
  const targets = allTargets(p).filter((t) => !t.retired && (only === undefined || t.id === only));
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
    record.frameId !== undefined ? SET_ASIDE : record.unassigned ? NOT_ASSIGNED : '', record.frameId ?? '', record.port ?? '', t.key!, 'value', ...cells,
  ]);
  for (const { record } of placeRecords(p, signalVariables(p)).off) {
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
  lines.push(...discreteLines(p, device, SET_ASIDE, only));
  return lines;
}

/** @param only the ID of a target: rows of other targets and of other LRUs are left as they are, and counted in the note. */
export function readCsv(p: Project, device: string, text: string, only?: string): CsvRead {
  const file = numbered(text);
  if (only === undefined || file.open !== undefined) return readFile(p, device, text, file);
  const [at, lru] = ['target', 'lru'].map((x) => file.head.indexOf(x));
  // A file without the column is one of an earlier version, with the names of the design.
  if (at < 0 && !isBuiltIn(only)) return { project: p, changes: [], refused: [{ row: 1, why: 'The file has no column target, so its names are those of Flight software and Simulation.' }] };
  if (at < 0) return readFile(p, device, text, file, only);
  const targets = allTargets(p);
  const cell = (cells: string[], i: number) => (cells[i] ?? '').trim();
  let [endpoints, lrus] = [0, 0];
  const body = file.body.filter(({ cells }) => {
    const t = targets.find((x) => x.key!.toLowerCase() === cell(cells, at).toLowerCase());
    if (t && t.id !== only) { endpoints++; return false; }
    // An LRU that is not there is refused with its reason.
    if (cell(cells, lru) && cell(cells, lru) !== device && deviceById(p, cell(cells, lru))) { lrus++; return false; }
    return true;
  });
  const left = (n: number, what: string) => n > 0 && `${n} ${n === 1 ? 'row is' : 'rows are'} for other ${what} and ${n === 1 ? 'is' : 'are'} not read.`;
  const read = readFile(p, device, text, { ...file, body });
  const note = [left(endpoints, 'endpoints'), left(lrus, 'LRUs'), read.note].filter(Boolean).join(' ');
  return { ...read, ...(note ? { note } : {}) };
}

function readFile(p: Project, device: string, text: string, file: ReturnType<typeof numbered>, only?: string): CsvRead {
  if (file.head.includes('target')) {
    const at = file.head.indexOf('signal_id');
    const isDiscrete = ({ cells }: { cells: string[] }) => at >= 0 && isDiscreteId(p, (cells[at] ?? '').trim());
    const [own, rest] = [file.body.filter(isDiscrete), file.body.filter((x) => !isDiscrete(x))];
    const read = readBindings(p, device, { ...file, body: rest });
    if (!own.length || file.open !== undefined) return read;
    const more = readDiscretes(read.project, device, file.head, own, SET_ASIDE);
    return { ...read, project: more.project, changes: [...read.changes, ...more.changes].sort((a, b) => a.row - b.row), refused: [...read.refused, ...more.refused].sort((a, b) => a.row - b.row) };
  }
  const r = readMappings(p, device, text, only);
  return { project: r.mappings === p.mappings ? p : givenPortIds(p, { ...p, mappings: r.mappings }), changes: r.changes, refused: r.refused, ...(r.note ? { note: r.note } : {}) };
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
  /** None for a name that is on no path. */
  path?: SignalPath;
  /** Where such a name is to be: a new one, or one that the row marks as not assigned. Otherwise it stays as it is. */
  place?: NoPath;
  /** The records of its target that are there now. */
  variable?: SoftwareMapping;
  bindings: SignalBinding[];
  key: string;
  says: string;
}

const names = (text: string) => text.split(';').map((x) => x.trim()).filter(Boolean);
/** Whether a cell says what is stored. Blanks at either end are not a change. */
const says = (cell: string, stored: string) => cell === stored || cell === stored.trim();

type Changed = { field: Field; was: string; now: string }[];

/** What of a row is other than its record says, each with what it was. */
function differences(r: Row): Changed {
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
  const offMappings = placeRecords(p, signalVariables(p)).off.map((x) => x.record);
  const offBindings = placeRecords(p, signalBindingsOf(p)).off.map((x) => x.record).filter((b) => (b.field ?? 'value') === 'value');
  const targets = allTargets(p);
  const refused: Refused[] = [];

  /** What one row is for, or why that cannot be told. Nothing where it changes nothing wherever it is meant. */
  const read = (row: number, cells: string[]): Row | string | undefined => {
    const cell = (name: string) => (head.includes(name) ? cells[head.indexOf(name)] ?? '' : undefined);
    const lru = cell('lru')?.trim() || device;
    const at = deviceById(p, lru);
    if (!at) return `${lru} is not an LRU of this project.`;
    const written = cell('signal_id')!.trim();
    const key = cell('target')!.trim();
    const target = targets.find((t) => t.key!.toLowerCase() === key.toLowerCase());
    const source = cell('source')?.trim() ?? '';
    const [frame, port, bus] = ['frame', 'port', 'bus'].map((x) => cell(x)?.trim() ?? '');
    const offOf = (id: string): (SoftwareMapping | SignalBinding)[] => (!target ? [] : isBuiltIn(target.id)
      ? offMappings.filter((m) => m.device === at.id && m.signalId === id)
      : offBindings.filter((b) => b.target === target.id && b.device === idOf(at) && b.signalId === id));
    // A file from before a signal was replaced: its name went to the new signal, and is not made a second time at the old one.
    const signalId = valuesAt(at.id).has(written) || offOf(written).length ? written : signalNow(p, written);
    const all = valuesAt(at.id).get(signalId) ?? [];
    /** The names of this target for this signal at this LRU that are on no path. */
    const off = offOf(signalId);
    const signal = signalById(p, signalId);
    if (!signal) return signalId ? `${at.id} neither sends nor receives ${signalId}.` : 'No signal_id.';
    if (!target) return key ? `No endpoint has the key ${key}.` : 'No endpoint.';
    if (target.retired) return `${target.name} is retired. Restore it to change its bindings.`;
    const field = cell('field')?.trim();
    if (field && field !== 'value') return `${field} is not a field that can be bound yet. Leave it empty, or write value.`;
    const given: Given = Object.fromEntries(CELLS.flatMap((f) => { const x = cell(f); return x === undefined ? [] : [[f, f === 'path' && !x.trim() ? '' : x]]; }));
    const make = (more: Pick<Row, 'path' | 'place' | 'variable' | 'bindings' | 'key'>): Row =>
      ({ row, lru: at.id, signal, source, target, given, says: JSON.stringify(given), ...more });
    const sent = all.find((v) => v.subscriptionId === undefined);
    const received = all.filter((v) => v.subscriptionId !== undefined);
    const isSource = (v: (typeof all)[number]) => source === v.text || source === v.row.from || source === v.subscriptionId;
    const meant = source ? received.filter(isSource) : sent ? [sent] : received;
    const sourceOk = (subscriptionId: string | undefined) => (source
      ? source === subscriptionId || received.some((v) => v.subscriptionId === subscriptionId && isSource(v))
      : subscriptionId === undefined || !sent);
    const paths = meant.flatMap((v) => v.paths);
    const recordsOn = (record: SoftwareMapping | SignalBinding) => ('target' in record ? { bindings: [record] } : { variable: record, bindings: [] });
    const onPath = (path: SignalPath): Row | string => {
      if (bus && bus !== path.bus && bus !== NOT_ASSIGNED && bus !== SET_ASIDE) return `The frame ${path.frameId} is on ${path.bus}, and the row says ${bus}.`;
      return make({
        path, ...(isBuiltIn(target.id) ? { variable: mappingFor(p, path), bindings: [] } : { bindings: bindingsAt(p, target.id, path) }),
        key: JSON.stringify([path.key, target.id]),
      });
    };
    const offKey = (x: NoPath) => JSON.stringify([at.id, signalId, x.subscriptionId, x.frameId, x.port, target.id]);
    const offPath = (record: SoftwareMapping | SignalBinding, place?: NoPath): Row => make({ ...recordsOn(record), ...(place ? { place } : {}), key: offKey(record) });
    /** The subscription that a name which is made gets: that of the one value the row means, or the one it names. */
    const subscriptionId = meant.length === 1 ? meant[0].subscriptionId : source.startsWith('ICD-SUB-') ? source : undefined;
    const sourceUnknown = () => `${at.id} does not receive ${signalId} from ${source}.`;
    const made = (more: NoPath): Row | string => {
      if (source && subscriptionId === undefined) return sourceUnknown();
      const place = { ...(subscriptionId === undefined ? {} : { subscriptionId }), ...more };
      return make({ place, bindings: [], key: offKey(place) });
    };

    if (frame === NOT_ASSIGNED || (!frame && bus === NOT_ASSIGNED)) {
      const open = off.filter((x) => x.frameId === undefined && sourceOk(x.subscriptionId));
      const marked = open.find((x) => x.unassigned);
      if (marked) return offPath(marked);
      return open[0] ? offPath(open[0], { unassigned: true }) : made({ unassigned: true });
    }
    if (frame) {
      const fit = paths.filter((x) => x.frameId === frame && (!port || isPort(x, port)));
      if (fit.length === 1) return onPath(fit[0]);
      if (fit.length) return `${signalId} comes in the frame ${frame} at several ports. Say which: ${fit.map(pathForFile).join(' or ')}.`;
      const aside = off.find((x) => x.frameId === frame && (x.port ?? '') === port && sourceOk(x.subscriptionId));
      if (aside) return offPath(aside);
      // A name whose path is gone, as a file from another copy of the project has it.
      if (/^ICD-PHY-\d+-[FA]\d+$/.test(frame) && !source === !port) return made({ frameId: frame, ...(port ? { port } : {}) });
      return `${at.id} has no path of ${signalId} in the frame ${frame}${port ? ` at the port ${port}` : ''}${source ? ` from ${source}` : ''}. ${paths.length ? `Its paths: ${paths.map(pathForFile).join(' or ')}.` : 'It has no path there.'}`;
    }

    // A name from before, which goes out with no path and no mark, comes back as it is.
    const before = off.find((x) => x.frameId === undefined && !x.unassigned && sourceOk(x.subscriptionId));
    if (before && !differences(offPath(before) as Row).length) return offPath(before);
    const nothing = Object.values(given).every((x) => !x);
    if (all.length && (!meant.length || (!source && !sent && received.length > 1))) {
      const choices = received.map((v) => v.text).join(' or ');
      if (!source) return `Does not say which source it is for: ${choices}.`;
      return sourceUnknown();
    }
    const narrowed = port ? meant.map((v) => ({ ...v, paths: v.paths.filter((x) => isPort(x, port)) })) : meant;
    const found = onlyPath(p, narrowed);
    if (found.path) return onPath(found.path);
    // A row that says nothing, where there is no name, changes nothing wherever it is meant.
    if (nothing && !off.length && narrowed.every((v) => v.paths.every((x) => (isBuiltIn(target.id) ? !mappingFor(p, x) : !bindingsAt(p, target.id, x).length)))) return undefined;
    if (!found.choices.length) {
      if (!off.length) return made({ unassigned: true });
      return `${signalId} has no path at ${at.id} yet: no frame carries it there.`;
    }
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
  const binding: { r: Row; fields: Changed }[] = [];
  let waiting = 0;
  let aside = 0;
  const changeOf = (r: Row, fields: Changed): Change => ({
    row: r.row, lru: r.lru, signalId: r.signal.id, source: r.source || undefined, target: r.target.name!,
    where: r.path ? pathText(p, r.path) : nameWhere(p, r.variable ?? r.bindings[0] ?? { device: r.lru, signalId: r.signal.id, ...r.place }),
    fields: r.place ? [{ field: 'frame', was: '', now: r.place.frameId ?? NOT_ASSIGNED }, ...fields] : fields,
  });
  for (const r of one) {
    const no = (why: string) => refused.push({ row: r.row, why });
    if (isBuiltIn(r.target.id)) {
      const cells = DESIGN[kindOf(r.target)];
      // A unit that says what the ICD says is no harm; any other would be lost.
      const extra = CELLS.find((f) => !cells[f] && r.given[f] && !(f === 'unit' && r.given[f] === r.signal.unit));
      if (extra) { no(extra === 'unit' ? `The unit ${r.given.unit} is not that of the ICD, ${r.signal.unit || 'none'}. ${r.target.name} has no unit of its own.` : `${r.target.name} has no ${extra}.`); continue; }
    }
    const fields = differences(r);
    const had = r.variable ?? r.bindings[0];
    // A name is made only where there is something to call it.
    if (!had && !r.path && (isBuiltIn(r.target.id) ? !fields.length : !r.given.path)) continue;
    if (!fields.length && !(had && r.place)) continue;
    if (!r.path && had && (!r.place || had.unassigned)) {
      no(`This name ${had.frameId === undefined ? 'is not assigned' : 'is set aside'}, and a file leaves it as it is. Assign, move or remove it on the page.`);
      continue;
    }
    if (!isBuiltIn(r.target.id)) { binding.push({ r, fields }); continue; }
    const { signal } = r;
    const unit = fields.find((f) => f.field === 'unit')?.now;
    if (unit && unit !== signal.unit) {
      const wrong = signal.type !== 'float' && signal.type !== 'uint' ? `has no unit, and the row states ${unit}.`
        : wrongUnit(convert(signal, { path: 'x', unit }, 'flight').problems)?.text;
      // A name that is made anew keeps the unit that it came with.
      if (wrong && !r.place) { no(`${signal.name} ${wrong}`); continue; }
    }
    const cells = DESIGN[kindOf(r.target)];
    writes.push({ device: r.lru, signalId: signal.id, path: r.path, place: r.place, had: r.variable, change: Object.fromEntries(fields.map((f) => [cells[f.field], f.now])) });
    if (r.place?.unassigned && !had && r.target.id === FSW.id) waiting++;
    if (r.place?.frameId && !had) aside++;
    changes.push(changeOf(r, fields));
  }

  let project = withVariables(p, writes);
  for (const { r, fields } of binding) {
    const no = (why: string) => refused.push({ row: r.row, why });
    const [had, ...more] = r.bindings;
    if (more.length) { no(`${r.target.name} has ${r.bindings.length} bindings for this path, as after a Git merge. Remove all but one.`); continue; }
    const patch: Partial<SignalBinding> = Object.fromEntries(fields.map((f) => [f.field, f.field === 'alternates' ? names(f.now) : f.now || undefined]));
    const { path } = r;
    const at: NoPath = path
      ? { ...(path.subscriptionId === undefined ? {} : { subscriptionId: path.subscriptionId }), frameId: path.frameId, ...(path.port === undefined ? {} : { port: path.port }) }
      : r.place!;
    let made;
    if (had && r.given.path === '') made = removeBinding(project, had.id);
    else {
      const bound = { ...(had ?? { path: '' }), ...patch };
      const { signal } = r;
      // The stated numbers would stay as they are, and be wrong for the new unit.
      if (had?.conversion && 'unit' in patch) { no(`A conversion is stated for ${had.unit || 'this binding'}. Change the unit on the page, where the conversion can be changed with it.`); continue; }
      if (bound.unit && (!had || 'unit' in patch)) {
        if (signal.type !== 'float' && signal.type !== 'uint') { no(`${signal.name} has no unit, and the row states ${bound.unit}.`); continue; }
        const wrong = wrongUnit(convert(signal, bound, 'binding').problems);
        if (wrong) { no(`${signal.name} ${wrong.text}`); continue; }
      }
      // One from before says its path from now on, which takes the place of `via`.
      made = had
        ? changeBinding(project, had.id, { ...patch, ...at, ...(path && had.frameId === undefined ? { via: undefined, unassigned: undefined } : {}) })
        : addBinding(project, { target: r.target.id, device: idOf(deviceById(p, r.lru)!), signalId: r.signal.id, ...at, path: '', ...(isObserver(project, r.target.id) ? OBSERVED : {}), ...patch });
    }
    if (made.refused !== undefined) { no(made.refused); continue; }
    project = made.project;
    if (r.place?.unassigned && !had) waiting++;
    if (r.place?.frameId && !had) aside++;
    changes.push(changeOf(r, fields));
  }

  return { project: project === p ? p : givenPortIds(p, project), changes: changes.sort((a, b) => a.row - b.row), refused: refused.sort((a, b) => a.row - b.row), ...(waiting || aside ? { note: [waiting && notAssignedNote(waiting), aside && setAsideNote(aside)].filter(Boolean).join(' ') } : {}) };
}

/** By its ID, or by its name, as a file has it that was written before the port was saved. */
const isPort = (x: SignalPath, port: string) => x.port === port || x.portName === port;

/** What tells the values of one LRU apart. */
const keyOf = (x: { signalId: string; subscriptionId?: string }) => JSON.stringify([x.signalId, x.subscriptionId]);
