import type { Project, SoftwareMapping } from '../../core/model/types';
import { deviceMessages } from './coverage';
import { csvRows, toCsv } from './csv';
import { allTargets, BUILT_IN_TARGETS } from './bindings/data';
import { discreteRows } from './bindings/discretes';
import { NOTHING_ELSE } from './bindings/edit';
import { variablesOfDiscrete, withDiscreteName } from './discreteVariables';
import { FIELDS, withoutEmpty, type MappingField } from './bindings/ofSource';
import { pathsOfLru, placeOf, type SignalPath, type ValuePaths } from './bindings/paths';
import { pathText } from './bindings/pathText';
import { separatorOf } from './sheets/files';
import { softwareFor } from './signalCatalogue';
import { mappingFor, messageOf } from './sources';
import { list } from './routing';
import { signalById } from './lookup';

/**
 * The CSV of earlier versions: one LRU's software mappings, keyed by signal ID, and no column `target`. Where the
 * device has a signal from several LRUs that send one message, the column `subscription` says which of them a row is
 * for. It is only there then. It is still read; what is written now is in lib/bindings/csv.ts.
 */

export const CSV_HEADER = ['signal_id', 'signal', 'variable', 'type', 'requirement', 'simulation'];
const COLUMNS = ['variable', 'type', 'requirement', 'simulation'] as const;

const usesOf = (p: Project, device: string, signalId: string) => softwareFor(p, signalId).filter((u) => u.device === device);

export function mappingsToCsv(p: Project, device: string): string {
  const rows = deviceMessages(p, device).flatMap((m) => m.signals.map(({ signal, mapping }) => ({
    source: usesOf(p, device, signal.id).find((u) => u.subscriptionId !== undefined && u.messages.includes(m.message))?.subscriptionId ?? mapping?.subscriptionId,
    cells: [signal.id, signal.name, mapping?.variable ?? '', mapping?.type ?? '', mapping?.requirement ?? '', mapping?.simulation ?? ''],
  })));
  const named = rows.some((r) => r.source !== undefined);
  return toCsv([named ? [...CSV_HEADER, 'subscription'] : CSV_HEADER, ...rows.map((r) => (named ? [...r.cells, r.source ?? ''] : r.cells))], { end: '\n' });
}

/** A row that is not applied: its number as a spreadsheet shows it, and why. */
export interface Refused { row: number; why: string }
/** What one row makes another: each field that is different, before and after. */
export interface Change { row: number; lru: string; signalId: string; source?: string; /** The path of the name, in the words of the grid. */ where?: string; target: string; fields: { field: string; was: string; now: string }[] }

/* ---------- Which path a row is for, and writing there ---------- */

/** "CAN-A at CAN1 (frame ICD-PHY-0301-F1, port P1)": a path as a person can give it in a file. */
export const pathForFile = (x: { bus: string; portName?: string; frameId: string; port?: string }): string =>
  `${x.bus}${x.portName ? ` at ${x.portName}` : ''} (frame ${x.frameId}${x.port ? `, port ${x.port}` : ''})`;

/**
 * The path of values of one signal that a row without one means: only where there is exactly one, and no other that just
 * a fault in the wiring takes away. Else the paths there are to choose from, which is none where nothing carries it.
 */
export function onlyPath(p: Project, values: ValuePaths[]): { path: SignalPath; choices?: never } | { path?: never; choices: string[] } {
  const paths = values.flatMap((x) => x.paths);
  const missing = values.flatMap(({ value }) => {
    // The target only says that the value is meant as it is, and no other that names no source.
    const place = placeOf(p, { device: value.lru, signalId: value.signal.id, subscriptionId: value.subscription, target: 'row' });
    return place.at === 'several' || place.at === 'none' ? place.missing ?? [] : [];
  });
  if (paths.length === 1 && !missing.length) return { path: paths[0] };
  return { choices: [...paths.map(pathForFile), ...missing.map((x) => `${pathForFile(x)}, which a fault in the wiring takes away`)] };
}

/** What a file says in the place of a path for a name that is marked as belonging to none. */
export const NOT_ASSIGNED = 'not assigned';

/** Where a name is that is on no path of the design: marked as not assigned, or set aside on a frame that is not there. */
export type NoPath = Pick<SoftwareMapping, 'subscriptionId' | 'frameId' | 'port' | 'unassigned'>;

/** What the preview of an import says of the names that it takes as not assigned. */
export const notAssignedNote = (n: number): string =>
  `${n === 1 ? 'One name is' : `${n} names are`} taken as not assigned: no frame carries the signal there, and the LRU has no name for it. ${n === 1 ? 'It stands' : 'They stand'} under Set aside until there is a path.`;

/** The same of names for a frame or port that the LRU does not have, as after a slip in an ID. They would wait there without a word. */
export const setAsideNote = (n: number): string =>
  `${n === 1 ? 'One name is' : `${n} names are`} for a frame or port that the LRU does not get the signal by, and ${n === 1 ? 'is' : 'are'} set aside. If that is not meant, look at the frame and port in ${n === 1 ? 'its row' : 'their rows'}.`;

/** One write of fields of a flight software variable: to the record that is there, or to a new one. */
export interface VariableWrite {
  /** By name. */
  device: string;
  signalId: string;
  path?: SignalPath;
  had?: SoftwareMapping;
  /** Instead of `path`, for a name that is on none. */
  place?: NoPath;
  change: Partial<Record<MappingField, string>>;
}

/** All of them in one pass, however many. A record that is changed says its path from then on. */
export function withVariables(p: Project, writes: VariableWrite[]): Project {
  const merged = new Map<unknown, VariableWrite>();
  for (const w of writes) {
    const key = w.had ?? w.path?.key ?? JSON.stringify([w.device, w.signalId, w.place]);
    const so = merged.get(key);
    merged.set(key, so ? { ...so, change: { ...so.change, ...w.change } } : w);
  }
  const replaced = new Map<SoftwareMapping, SoftwareMapping | undefined>();
  const added: SoftwareMapping[] = [];
  for (const { device, signalId, path, place, had, change } of merged.values()) {
    const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...had, ...place, ...change };
    if (path) {
      delete next.unassigned;
      if (path.subscriptionId !== undefined) next.subscriptionId = path.subscriptionId;
      next.frameId = path.frameId;
      if (path.port !== undefined) next.port = path.port;
    }
    withoutEmpty(next);
    const empty = FIELDS.every((f) => !next[f]);
    if (had) replaced.set(had, empty ? undefined : next);
    else if (!empty) added.push(next);
  }
  if (!replaced.size && !added.length) return p;
  return { ...p, mappings: [...p.mappings.flatMap((m) => (replaced.has(m) ? replaced.get(m) ?? [] : m)), ...added] };
}

/* ---------- Reading ---------- */

export interface CsvResult {
  mappings: SoftwareMapping[];
  /** The rows that are applied, whether they change anything or not, and how many are not. */
  applied: number;
  skipped: number;
  refused: Refused[];
  changes: Change[];
  note?: string;
}

/** The rows of a file with their numbers, the empty ones left out, and its heading in small letters. */
export function numbered(text: string): { head: string[]; body: { row: number; cells: string[] }[]; open?: number } {
  // A spreadsheet may save with a byte order mark, and with ; or a tab between the cells.
  const plain = text.replace(/^\uFEFF/, '');
  const { rows, open } = csvRows(plain, separatorOf(plain)[0]);
  const all = rows.map((cells, i) => ({ row: i + 1, cells })).filter((r) => r.cells.some((v) => v.trim() !== ''));
  return { head: (all[0]?.cells ?? []).map((h) => h.trim().toLowerCase()), body: all.slice(1), open };
}

/**
 * Rows that are for one thing and say different things. None of them is applied: which one is meant cannot be told.
 * A file of an earlier version has a signal in two messages twice, saying the same, and that is one row.
 */
export function atOdds<T extends { row: number; key: string; says: string }>(rows: T[]): Map<number, string> {
  const groups = new Map<string, T[]>();
  for (const r of rows) { const same = groups.get(r.key); if (same) same.push(r); else groups.set(r.key, [r]); }
  const out = new Map<number, string>();
  for (const same of groups.values()) {
    if (new Set(same.map((r) => r.says)).size < 2) continue;
    for (const r of same) out.set(r.row, `A duplicate: rows ${same.map((x) => x.row).join(' and ')} are for the same value and say different things.`);
  }
  return out;
}

const [FSW, SIM] = BUILT_IN_TARGETS;

/** Apply CSV rows to the device's mappings. Returns the new list and counts. */
export function applyCsv(p: Project, device: string, text: string): { mappings: SoftwareMapping[]; applied: number; skipped: number } {
  const { mappings, applied, skipped } = readMappings(p, device, text);
  return { mappings, applied, skipped };
}

/**
 * The same, with what each row changes and why one is not applied. A column that is not in the file changes nothing.
 * The file says no path, so a row is applied where the signal, and the source it names, have exactly one. Where nothing
 * carries it and the LRU has no name for it, the name is taken as not assigned.
 * @param only Flight software or Simulation: the columns of the other are taken as not there, and its names are counted.
 */
export function readMappings(p: Project, device: string, text: string, only?: string): CsvResult {
  const { head, body, open } = numbered(text);
  const col = (name: string) => head.indexOf(name);
  const [iId, iSub] = ['signal_id', 'subscription'].map(col);
  const others = COLUMNS.filter((f) => only !== undefined && (f === 'simulation') !== (only === SIM.id));
  const at = COLUMNS.map((f) => (others.includes(f) ? -1 : col(f)));
  const name = others.length && col(others[0]) >= 0 ? body.filter(({ cells }) => cells[col(others[0])]?.trim()).length : 0;
  const left = name ? `${name} ${name === 1 ? 'name' : 'names'} of ${allTargets(p).find((t) => t.id === (only === SIM.id ? FSW : SIM).id)!.name} ${name === 1 ? 'is' : 'are'} not read.` : '';
  const none = (why: string): CsvResult => ({ mappings: p.mappings, applied: 0, skipped: body.length, changes: [], refused: [{ row: open ?? 1, why }] });
  if (open !== undefined) return none('A quotation mark is opened here and never closed.');
  if (iId < 0 || at.every((i) => i < 0)) return none('The first row has to name the column signal_id, and one of variable, type, requirement and simulation.');
  const valuesOf = new Map<string, ValuePaths[]>();
  for (const x of pathsOfLru(p, device)) { const so = valuesOf.get(x.value.signal.id); if (so) so.push(x); else valuesOf.set(x.value.signal.id, [x]); }

  const rows = body.map(({ row, cells }) => {
    const signalId = (cells[iId] ?? '').trim();
    const named = iSub < 0 ? '' : (cells[iSub] ?? '').trim();
    /** Only what the file has a column for. */
    const given: Partial<Record<(typeof COLUMNS)[number], string>> = Object.fromEntries(COLUMNS.flatMap((f, i) => (at[i] < 0 ? [] : [[f, cells[at[i]] ?? '']])));
    return { row, signalId, named, given, key: JSON.stringify([signalId, named]), says: JSON.stringify(given) };
  });
  const twice = atOdds(rows);

  let applied = 0;
  const refused: Refused[] = [];
  const changes: Change[] = [];
  const writes: VariableWrite[] = [];
  const written = new Set<string>();
  let waiting = 0;
  /** With the names of discretes in it. */
  let base = p;
  const nameOf = (id: string) => allTargets(p).find((x) => x.id === id)!.name!;
  for (const { row, signalId, named, given } of rows) {
    const no = (why: string) => refused.push({ row, why });
    if (twice.has(row)) { no(twice.get(row)!); continue; }
    const all = valuesOf.get(signalId) ?? [];
    const mine = p.mappings.filter((m) => m.device === device && m.signalId === signalId);
    const says = Object.values(given).some((x) => x);
    const discrete = discreteRows(p, device).find((r) => r.discrete.id === signalId);
    if (discrete) {
      if (given.type?.trim() || given.requirement?.trim()) { no(NOTHING_ELSE); continue; }
      const several = variablesOfDiscrete(p, device, signalId).length;
      if (several > 1) { no(`${device} has ${several} variables for this discrete, as after a Git merge. Remove all but one.`); continue; }
      applied++;
      const change = Object.fromEntries((['variable', 'simulation'] as const).flatMap((f) => (given[f] === undefined ? [] : [[f, given[f]]])));
      const next = withDiscreteName(base, device, signalId, change);
      if (next === base) continue;
      base = next;
      const now = variablesOfDiscrete(next, device, signalId)[0];
      for (const [t, f] of [[FSW.id, 'variable'], [SIM.id, 'simulation']] as const) {
        const [was, is] = [discrete.mapping?.[f] ?? '', now?.[f] ?? ''];
        if (was !== is) changes.push({ row, lru: device, signalId, where: discrete.where, target: nameOf(t), fields: [{ field: f, was, now: is }] });
      }
      continue;
    }
    if (!all.length && (mine.length || !says || !signalById(p, signalId))) { no(signalId ? `${device} neither sends nor receives ${signalId}.` : 'No signal_id.'); continue; }
    const values = named ? all.filter((x) => x.value.subscription === named) : all;
    if (all.length && !values.length) { no(`${device} has no source ${named} of ${signalId}.`); continue; }
    const found = onlyPath(p, values);
    if (!found.path) {
      if (!found.choices.length && !mine.length && says) {
        applied++;
        waiting++;
        writes.push({ device, signalId, place: { unassigned: true, ...(named ? { subscriptionId: named } : {}) }, change: given });
        changes.push({ row, lru: device, signalId, source: named || undefined, where: 'not assigned to a path', target: nameOf(FSW.id), fields: [{ field: 'frame', was: '', now: NOT_ASSIGNED }, ...COLUMNS.flatMap((f) => (given[f] ? [{ field: f, was: '', now: given[f]! }] : []))] });
        continue;
      }
      // A row that says nothing, about a signal that has no name here, changes nothing wherever it is meant.
      if (!says && !mine.length) { applied++; continue; }
      const sources = values.flatMap(({ value }) => (value.subscription === undefined ? [] : [`${value.subscription} (from ${fromOf(p, value.subscription)})`]));
      if (!named && values.length > 1 && sources.length === values.length) { no(`Does not say which source it is for. Give the column subscription: ${sources.join(' or ')}.`); continue; }
      no(found.choices.length
        ? `${signalId} has several paths at ${device}, and the file does not say which the row is for: ${found.choices.join(' or ')}. Import it as a file with the columns target, frame and port.`
        : `${signalId} has no path at ${device} yet: no frame carries it there.`);
      continue;
    }
    const { path } = found;
    applied++;
    // Two rows of the file that say the same are one.
    if (written.has(path.key)) continue;
    written.add(path.key);
    const had = mappingFor(p, path);
    const shown = had ?? values[0].value.messages.map((m) => mappingFor(p, device, signalId, m.id)).find(Boolean);
    const differs = COLUMNS.filter((f) => given[f] !== undefined && given[f] !== (shown?.[f] ?? ''));
    if (!differs.length) continue;
    // Also what the row does not say, of a variable that was shown here without being of this path.
    const change = { ...(had || !shown ? {} : { variable: shown.variable, type: shown.type, unit: shown.unit ?? '', requirement: shown.requirement, simulation: shown.simulation ?? '' }), ...given };
    writes.push({ device, signalId, path, had, change });
    // The old simulation name stands in the same record, and is a target of its own.
    for (const [t, mine] of [[FSW.id, differs.filter((f) => f !== 'simulation')], [SIM.id, differs.filter((f) => f === 'simulation')]] as const) {
      if (mine.length) changes.push({ row, lru: device, signalId, source: named || undefined, where: pathText(p, path), target: nameOf(t), fields: mine.map((f) => ({ field: f, was: had?.[f] ?? '', now: given[f]! })) });
    }
  }
  return { mappings: withVariables(base, writes).mappings, applied, skipped: refused.length, refused, changes, ...(waiting || left ? { note: [left, waiting && notAssignedNote(waiting)].filter(Boolean).join(' ') } : {}) };
}

/** Who sends what a subscription brings. */
function fromOf(p: Project, subscriptionId: string): string {
  const message = messageOf(p, subscriptionId);
  return list(Object.entries((message && p.roles[message]) || {}).flatMap(([lru, role]) => (role === 'P' ? [lru] : []))) || 'nobody';
}
