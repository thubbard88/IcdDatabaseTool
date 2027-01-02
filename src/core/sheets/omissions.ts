import { baselineProject, exportProblem } from '../released';
import { toCsv, csvRows } from '../csv';
import { emptyProject } from '../model/empty';
import type { Baseline, Project } from '../model/types';
import { kept } from '../stored/records';
import { DESIGN_KEYS } from '../stored/validate';
import type { ReadFile } from './files';
import type { Grid } from './grid';
import { propose, rowsIn } from './mapping';
import { planImport } from './plan';
import { csvFiles, sheetsOf } from './workbook';
import type { OutSheet } from './xlsx';

/**
 * What of a project a spreadsheet will not hold (issue #409). Nothing here says it by itself: the file is made as the
 * export makes it, read into an empty project as the import reads it, and the two projects are compared. So the list
 * follows the export and the import when they change. What is compared and has no category of its own is still listed.
 */

export type SheetFormat = 'xlsx' | 'csv';

export interface Affected {
  /** The list of the project that the record is in, such as "devices". */
  in: string;
  id: string;
  name: string;
  /** What of the record is lost, as the names of its values. Empty: the whole record. */
  what: string[];
}

export interface Omission {
  category: CategoryId;
  title: string;
  reason: string;
  /** What becomes of it when the file is imported into an empty project. */
  intoEmpty: string;
  /** What becomes of it when the file updates the project it came from. */
  updating: string;
  records: Affected[];
}

const KEEPS = 'The project keeps it.';
const category = (title: string, reason: string, intoEmpty: string) => ({ title, reason, intoEmpty, updating: KEEPS });

export const CATEGORIES = {
  types: category('Bus types, connector types and sampling methods of your own', 'The sheets have no place for their definitions.', 'They are missing, and so is all that needs one of them, such as a bus, what is sent on it or a connector. A project that has these definitions takes it.'),
  endpoints: category('Software endpoints, signal bindings and configurations', 'The sheets have no place for them. Only the variables of Flight software are on the sheet Software.', 'They are missing.'),
  discreteVariables: category('Flight software variables of discretes', 'The sheet Software is for signals. The CSV of Signal bindings has these.', 'They are missing.'),
  unitNeeds: category('Needs of units, strapped IDs and reasons for port changes', 'The sheets have no place for what a unit needs by its own description, for the ID that it is strapped to, or for why the ports of released hardware were changed.', 'They are missing.'),
  hardware: category('Hardware that a description says once', 'The sheets show the whole values of each LRU. They have no place for the hardware of a description, or for which part of it an LRU uses and why it differs.', 'Each LRU has the whole values as its own. No description says them.'),
  sources: category('How many independent sources an LRU needs', 'The sheets have no place for it.', 'It is missing.'),
  software: category('Blocks of software, their types and places', 'The sheets have no place for them.', 'They are missing.'),
  provenance: category('Where records came from', 'The sheets do not say which library package a record came from.', 'The records come without it.'),
  review: category('Commits, releases, approvals and accepted warnings', 'A spreadsheet holds one state of the ICD and no history.', 'There is no history. Nothing is committed, released or approved.'),
  changedBy: category('Who changed what', 'The sheets do not say who saved a record, or when.', 'It is not known.'),
  drawing: category('Places on Topology, colours and drawing of layouts', 'The sheets hold no places, and colours and drawing only of some layouts.', 'The diagram is arranged anew, and the colours and drawing are the usual ones.'),
  requirementNames: category('What generated requirement IDs call an LRU or a bus', 'The sheets have no place for it.', 'Requirement IDs are made anew from the names and can differ.'),
  oldLayouts: category('Layouts that belong to no frame', 'They are from an earlier version, and there is no frame to put them on.', 'They are missing.'),
  receivers: category('Receivers that the import does not take', 'An LRU is made a receiver only of a message that is completely defined and reaches it.', 'These LRUs do not receive the message. Routing leaves them out.'),
  unsent: category('Messages that no LRU sends, receives or carries', 'A file cannot make a message of an LRU of them.', 'Each comes as a message definition with its signals.'),
  newIds: category('IDs that are not of the form the project gives', 'An import makes IDs of its own form.', 'The record gets a new ID.'),
  other: category('Other values', 'They come back different, or not at all.', 'They are missing or differ.'),
} as const;
export type CategoryId = keyof typeof CATEGORIES;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const blank = (x: unknown): boolean => x === undefined || x === '' || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length);

/** The values of `a` that `b` does not hold, by their paths. Parts of a list are found by their ID, or by what fits best. */
function lostFrom(a: unknown, b: unknown, path = ''): string[] {
  if (a === b || blank(a)) return [];
  if (Array.isArray(a)) {
    if (!Array.isArray(b)) return [path];
    const byId = new Map(b.filter(isObj).map((x) => [x.id, x]));
    return a.flatMap((x) => {
      if (isObj(x)) return lostFrom(x, typeof x.id === 'string' ? byId.get(x.id) : best(x, b), path);
      return blank(x) || b.includes(x) || b.some((y) => Array.isArray(y) && !lostFrom(x, y).length) ? [] : [path];
    });
  }
  if (isObj(a)) return isObj(b) ? Object.entries(a).flatMap(([k, x]) => lostFrom(x, b[k], path ? `${path}.${k}` : k)) : [path];
  return [path];
}
function best(x: unknown, among: unknown[]): unknown {
  let found: unknown;
  let least = Infinity;
  for (const y of among) {
    const n = lostFrom(x, y).length;
    if (n < least) [found, least] = [y, n];
    if (!n) break;
  }
  return found;
}

/** The sheets as the import would have them from the file. */
function read(sheets: OutSheet[], format: SheetFormat): ReadFile[] {
  const grid = (name: string, rows: (string | number | null | undefined)[][]): Grid => ({
    name, notes: [], rows: rows.map((r, i) => ({ n: i + 1, cells: r.map((v) => (v === null || v === undefined || String(v).trim() === '' ? undefined : { kind: typeof v === 'number' ? 'number' as const : 'text' as const, value: v })) })).filter((r) => r.cells.some(Boolean)),
  });
  if (format === 'xlsx') return [{ name: 'x.xlsx', sum: '', grids: sheets.map((s) => grid(s.name, [s.columns.map((c) => c.heading), ...s.rows])) }];
  return csvFiles(sheets).map((f) => ({ name: f.name, sum: f.name, grids: [grid(f.name.replace(/\.csv$/, ''), csvRows((f.bytes as string).replace(/^\uFEFF/, ''), ',').rows)] }));
}

/** The lists of a project by which a record is told. */
const ID: Record<string, (x: Obj) => unknown> = {
  mappings: (x) => [x.device, x.discreteId ?? x.signalId, x.subscriptionId, x.frameId].filter(Boolean).join(' '),
  connectors: (x) => `${x.dev} ${x.ref}`,
  discreteLinks: (x) => `${x.bus} ${x.from} ${x.to}`,
  approvalRecords: (x) => [x.role, x.name, x.date].join(' '),
  history: (x) => x.rev,
  baselines: (x) => x.label,
  dispositions: (x) => x.finding,
  busTypes: (x) => x.name,
};
/** Records of the same kind that could be this one in the other project. */
const SAME: Record<string, (x: Obj) => unknown> = { ...ID, mappings: (x) => [x.device, x.discreteId ?? x.signalId].join(' ') };
/** Worked out from the rest, or compared as part of something else. */
const NOT_COMPARED = new Set(['oldNames', 'committed', 'records']);

interface Entry { in: string; id: string; value: unknown; same: string }
function entries(project: Obj): Entry[] {
  return Object.entries(project).flatMap(([key, v]): Entry[] => {
    if (NOT_COMPARED.has(key) || blank(v)) return [];
    if (Array.isArray(v)) return v.map((x) => {
      const id = isObj(x) ? String(ID[key]?.(x) ?? x.id) : String(x);
      return { in: key, id, value: x, same: isObj(x) ? String(SAME[key]?.(x) ?? x.id) : id };
    });
    if (key === 'lastChanged' || key === 'removedIds') return Object.entries(v as Obj).map(([id, x]) => ({ in: key, id, value: x, same: id }));
    return [{ in: 'project', id: key, value: v, same: key }];
  });
}

/** A title that is made from the data of a transmission says nothing of its own. */
const withoutMadeTitles = (p: Obj): Obj => ({ ...p, realizations: (p.realizations as Obj[]).map(({ title, ...r }) => (r.example ? { ...r, title } : r)) });

/** Transmissions that came back under another ID, and what else was named after one: old ID to new. */
function renamed(a: Obj[], b: Obj[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set(a.map((x) => x.id));
  for (const x of a) {
    if (b.some((y) => y.id === x.id)) continue;
    const y = b.find((z) => !taken.has(z.id) && z.messageId === x.messageId && z.bus === x.bus);
    if (!y) continue;
    taken.add(y.id);
    const pair = (from: unknown, to: unknown) => { if (typeof from === 'string' && typeof to === 'string' && from !== to) out.set(from, to); };
    pair(x.id, y.id);
    pair(x.encodingId, y.encodingId);
    (x.frames as Obj[]).forEach((f, i) => { const g = (y.frames as Obj[])[i]; pair(f.id, g?.id); pair(f.of, g?.of); });
  }
  return out;
}
const replaced = (v: unknown, ids: ReadonlyMap<string, string>): unknown => (typeof v === 'string' ? ids.get(v) ?? v : Array.isArray(v) ? v.map((x) => replaced(x, ids)) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaced(x, ids)])) : v);

/** The records that are lost because a type of the project's own is not there, and those that name one of them. */
function needingTypes(a: Obj): Set<string> {
  const list = (k: string) => (a[k] ?? []) as Obj[];
  const bus = new Set(list('busTypes').map((t) => t.name));
  const connector = new Set(list('connectorTypes').map((t) => t.id));
  const ids = new Set<string>([...list('buses').filter((x) => bus.has(x.protocol)).map((x) => x.id as string), ...list('connectors').filter((x) => connector.has(x.type)).map((x) => `${x.dev} ${x.ref}`)]);
  for (const r of list('realizations')) if (ids.has(r.bus as string)) for (const id of [r.id, ...(r.frames as Obj[]).map((f) => f.id), ...((r.channels ?? []) as Obj[]).map((c) => c.id)]) ids.add(id as string);
  return ids;
}

interface Context { types: Set<string>; busTypes: Set<unknown>; methods: Set<unknown>; unsent: Set<string> }
const TYPE_LISTS = new Set(['busTypes', 'connectorTypes', 'samplingMethods']);
const ENDPOINTS = new Set(['targets', 'signalBindings', 'configurations', 'symbolLists']);
const SOFTWARE = new Set(['blocks', 'blockTypes', 'blockPlaces']);
const HISTORY = new Set(['history', 'baselines', 'approvals', 'approvalRecords', 'dispositions', 'removedIds']);
const HISTORY_VALUES = new Set(['baselineLabel', 'baseline', 'nextRelease', 'commitDraft', 'missingApprovals', 'releasePolicy', 'selfApproval']);
/** Where shared hardware stands in what is stored (issue 408). */
const HARDWARE_IN = new Set(['interfaces', 'connectors', 'discreteLinks', 'realizations']);
const DRAWN = /(^|\.)(diagram|collapsed|color|fill)(\.|$)|layout\.(perRow|major|reversed|colLeft|colRight|tickNote|origin)$/;

const mentions = (v: unknown, ids: ReadonlySet<string>): boolean => (typeof v === 'string' ? ids.has(v) : Array.isArray(v) ? v.some((x) => mentions(x, ids)) : isObj(v) && Object.values(v).some((x) => mentions(x, ids)));

/** Which category a value of a record that is there belongs to. */
function ofValue(e: Entry, path: string, c: Context): CategoryId {
  const value = e.value as Obj;
  if (SOFTWARE.has(e.in) || (e.in === 'project' && e.id === 'blockSettings')) return 'software';
  if (e.in === 'project') return e.id === 'library' ? 'provenance' : e.id === 'requirementIds' ? 'requirementNames' : HISTORY_VALUES.has(e.id) ? 'review' : 'other';
  if (HARDWARE_IN.has(e.in) && /(^|\.)(hardware|use|sourceUse|receiverUse|fromWire|toWire)(\.|$)/.test(path)) return 'hardware';
  if (/(^|\.)(libraryIds|origin|supplierSheets)(\.|$)/.test(path)) return 'provenance';
  if ((e.in === 'devices' || e.in === 'buses') && path === 'code') return 'requirementNames';
  if (e.in === 'realizations' && path.startsWith('unassignedLayout')) return 'oldLayouts';
  if (/inputs\.(minRateHz|timeoutMs|resolution|configurable)|^strapped|^portChanges/.test(path)) return 'unitNeeds';
  if (e.in === 'devices' && path.startsWith('sampling') && c.methods.has((value.sampling as Obj).method)) return 'types';
  if (e.in === 'devices' && path === 'ports.bus' && (value.ports as Obj[]).some((p) => c.types.has(p.bus as string))) return 'types';
  if (e.in === 'deviceTypes' && path.startsWith('ports') && (value.ports as Obj[]).some((p) => c.busTypes.has(p.protocol))) return 'types';
  return DRAWN.test(path) ? 'drawing' : 'other';
}
/** Which category a record that is gone belongs to. */
function ofRecord(e: Entry, c: Context): CategoryId {
  if (e.in === 'project') return ofValue(e, '', c);
  if (TYPE_LISTS.has(e.in)) return 'types';
  if (ENDPOINTS.has(e.in)) return 'endpoints';
  if (HISTORY.has(e.in)) return 'review';
  if (e.in === 'sourceNeeds') return 'sources';
  if (SOFTWARE.has(e.in)) return 'software';
  if (e.in === 'lastChanged') return 'changedBy';
  if (e.in === 'mappings' && (e.value as Obj).discreteId !== undefined) return 'discreteVariables';
  if (c.types.has(e.id) || mentions(e.value, c.types)) return 'types';
  if (e.in === 'subscriptions') return 'receivers';
  if (e.in === 'messages' && c.unsent.has(e.id)) return 'unsent';
  return 'other';
}

const PROJECT_VALUES: Record<string, string> = {
  baselineLabel: 'Name of the baseline', baseline: 'Baseline', nextRelease: 'Number of the next release', commitDraft: 'Draft of the commit message',
  missingApprovals: 'What a missing approval does', releasePolicy: 'What blocks a release', selfApproval: 'Whether people may approve their own work', library: 'Who the project is as a library supplier', requirementIds: 'How requirement IDs are made', blockSettings: 'Settings of the software',
};

/** What to call a record. */
function namesOf(p: Project, list: Entry[]): (e: Entry) => string {
  const by = new Map<string, string>();
  for (const x of [...p.subsystems, ...p.signals, ...p.messages, ...p.buses]) by.set(x.id, x.name);
  for (const d of p.devices) by.set(d.uid ?? d.id, d.id);
  const of = (id: unknown) => by.get(String(id)) ?? String(id);
  for (const l of p.discreteLinks) for (const d of l.discretes) by.set(d.id, d.name);
  for (const e of list) {
    const x = e.value as Obj;
    if (e.in === 'realizations') by.set(e.id, `${of(x.messageId)} on ${of(x.bus)}`);
    else if (isObj(x) && !by.has(e.id)) {
      const name = x.name ?? x.label ?? (Array.isArray(x.revisions) ? (x.revisions[0] as Obj | undefined)?.name : undefined);
      if (typeof name === 'string') by.set(e.id, name);
    }
  }
  return (e) => {
    const x = (isObj(e.value) ? e.value : {}) as Obj;
    if (e.in === 'mappings') return `${String(x.variable)} at ${of(x.device)}`;
    if (e.in === 'signalBindings') return `${String(x.path)} at ${of(x.device)}`;
    if (e.in === 'subscriptions') return `${of(x.device)} receives ${of(x.messageId)}`;
    if (e.in === 'sourceNeeds') return `${of(x.signalId)} at ${of(x.receiver)}`;
    if (e.in === 'connectors') return `${String(x.ref)} of ${of(x.dev)}`;
    if (e.in === 'discreteLinks') return `${of(x.from)} to ${of(x.to)}`;
    if (e.in === 'history') return `${e.id}: ${String(x.message)}`;
    if (e.in === 'dispositions') return String(x.item);
    if (e.in === 'lastChanged') return of(e.id.slice(e.id.indexOf('/') + 1));
    if (e.in === 'removedIds') return String(e.value);
    if (e.in === 'project') return PROJECT_VALUES[e.id] ?? e.id;
    return by.get(e.id) ?? e.id;
  };
}

/** A baseline alone: the design it froze and its own release, with nothing of the working copy. */
function frozen(p: Project, b: Baseline): Project {
  const from = baselineProject(p, b);
  if (!from) throw new Error(exportProblem(b) ?? 'The baseline cannot be read.');
  const design = Object.fromEntries(DESIGN_KEYS.flatMap((k) => (from[k as keyof Project] === undefined ? [] : [[k, from[k as keyof Project]]])));
  const { requirementIds: _ids, ...none } = emptyProject();
  return { ...none, ...design, committed: design, oldNames: p.oldNames, baselines: [b] } as unknown as Project;
}

/**
 * Every category, those with nothing in them too. `records` is empty for them. For a baseline it is what the export of
 * that baseline does not hold.
 */
export function omissionsOf(project: Project, format: SheetFormat, baseline?: Baseline): Omission[] {
  const p = baseline ? frozen(project, baseline) : project;
  const plan = planImport(emptyProject(), rowsOfFiles(read(sheetsOf(project, baseline), format)), { answers: {}, without: [] });
  const [before, after] = [withoutMadeTitles(kept(p) as unknown as Obj), withoutMadeTitles(kept(plan.project) as unknown as Obj)];
  const ids = renamed(before.realizations as Obj[], after.realizations as Obj[]);
  const original = entries(before);
  const got = new Map<string, unknown[]>();
  for (const e of entries(after)) { const key = `${e.in} ${e.same}`; got.set(key, [...(got.get(key) ?? []), e.value]); }

  const list = (k: string) => (before[k] ?? []) as Obj[];
  const unsent = new Set(plan.unsent.map((x) => x.name));
  const context: Context = { types: needingTypes(before), busTypes: new Set(list('busTypes').map((t) => t.name)), methods: new Set(list('samplingMethods').map((t) => t.id)), unsent: new Set(p.messages.filter((m) => unsent.has(m.name)).map((m) => m.id)) };
  const nameOf = namesOf(p, original);
  const found = new Map<CategoryId, Affected[]>();
  const add = (category: CategoryId, e: Entry, what: string[]) => {
    const one: Affected = { in: e.in, id: e.id, name: nameOf(e), what };
    const have = found.get(category);
    if (have) have.push(one); else found.set(category, [one]);
  };

  for (const e of original) {
    const now = replaced(e.value, ids);
    const id = ids.get(e.same) ?? e.same;
    if (ids.has(e.id) && e.in === 'realizations') add('newIds', e, ['id']);
    const others = got.get(`${e.in} ${id}`);
    if (!others) { add(ofRecord(e, context), e, []); continue; }
    const lost = lostFrom(now, best(now, others));
    const by = new Map<CategoryId, Set<string>>();
    for (const path of lost) { const c = ofValue(e, path, context); by.set(c, (by.get(c) ?? new Set()).add(path || e.id)); }
    for (const [c, paths] of by) add(c, e, [...paths]);
  }
  // A project that numbers its requirement IDs by order gets the other way of naming them.
  if (!p.requirementIds && p.messages.length) add('requirementNames', { in: 'project', id: 'requirementIds', value: undefined, same: '' }, []);

  return (Object.keys(CATEGORIES) as CategoryId[]).map((c) => ({ category: c, ...CATEGORIES[c], records: found.get(c) ?? [] }));
}
const rowsOfFiles = (files: ReadFile[]) => rowsIn(files, propose(files));

export const losesSomething = (list: Omission[]): boolean => list.some((o) => o.records.length > 0);

/** The list as a CSV file, one row for each affected record. */
export const omissionsCsv = (list: Omission[]): string => '\uFEFF' + toCsv([
  ['Category', 'Record', 'ID', 'What is not held', 'Reason', 'Into an empty project', 'Updating this project'],
  ...list.flatMap((o) => o.records.map((r) => [o.title, r.name, r.id, r.what.join('; ') || 'The whole record', o.reason, o.intoEmpty, o.updating])),
]);
