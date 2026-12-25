import type { Project, SoftwareMapping } from '../model/types';
import { deviceMessages } from './coverage';
import { csvRows, toCsv } from './csv';
import { withOwnMapping } from './bindings/ofSource';
import { separatorOf } from './sheets/files';
import { softwareFor } from './signalCatalogue';
import { otherSources, subscriptionOf } from './sources';
import { allTargets, BUILT_IN_TARGETS, pathOf } from './bindings/data';

/**
 * The CSV of earlier versions: one LRU's software mappings, keyed by signal ID, and no column `target`. Where the
 * device has a signal from several LRUs that send one message, the column `subscription` says which of them a row is
 * for. It is only there then. It is still read; what is written now is in lib/bindings/csv.ts.
 */

export const CSV_HEADER = ['signal_id', 'signal', 'variable', 'type', 'requirement', 'simulation'];
const FIELDS = ['variable', 'type', 'requirement', 'simulation'] as const;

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
export interface Change { row: number; lru: string; signalId: string; source?: string; target: string; fields: { field: string; was: string; now: string }[] }

export interface CsvResult {
  mappings: SoftwareMapping[];
  /** The rows that are applied, whether they change anything or not, and how many are not. */
  applied: number;
  skipped: number;
  refused: Refused[];
  changes: Change[];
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

/** The same, with what each row changes and why one is not applied. A column that is not in the file changes nothing. */
export function readMappings(p: Project, device: string, text: string): CsvResult {
  const { head, body, open } = numbered(text);
  const col = (name: string) => head.indexOf(name);
  const [iId, iSub] = ['signal_id', 'subscription'].map(col);
  const at = FIELDS.map(col);
  const none = (why: string): CsvResult => ({ mappings: p.mappings, applied: 0, skipped: body.length, changes: [], refused: [{ row: open ?? 1, why }] });
  if (open !== undefined) return none('A quotation mark is opened here and never closed.');
  if (iId < 0 || at.every((i) => i < 0)) return none('The first row has to name the column signal_id, and one of variable, type, requirement and simulation.');
  const valid = new Set(deviceMessages(p, device).flatMap((m) => m.signals.map((s) => s.signal.id)));
  /** The use of the signal that a row is for. */
  const useFor = (signalId: string, named: string) => {
    const uses = usesOf(p, device, signalId);
    if (named) return uses.find((u) => u.subscriptionId === named || (u.subscriptionId === undefined && u.messages.some((m) => subscriptionOf(p, m.id, device) === named)));
    return uses.find((u) => u.subscriptionId === undefined) ?? (uses.length === 1 ? uses[0] : undefined);
  };
  /** The message of a row that names one of several sources in different messages: it changes that one alone. */
  const ownMessage = (signalId: string, named: string) => (named ? otherSources(p, device, signalId).find((m) => subscriptionOf(p, m.id, device) === named) : undefined);

  const rows = body.map(({ row, cells }) => {
    const signalId = (cells[iId] ?? '').trim();
    const named = iSub < 0 ? '' : (cells[iSub] ?? '').trim();
    /** Only what the file has a column for. */
    const given: Partial<Record<(typeof FIELDS)[number], string>> = Object.fromEntries(FIELDS.flatMap((f, i) => (at[i] < 0 ? [] : [[f, cells[at[i]] ?? '']])));
    return { row, signalId, named, given, key: JSON.stringify([signalId, named]), says: JSON.stringify(given) };
  });
  const twice = atOdds(rows);

  let mappings = p.mappings;
  let applied = 0;
  const refused: Refused[] = [];
  const changes: Change[] = [];
  const noted = (row: number, signalId: string, source: string | undefined, before: SoftwareMapping | undefined, after: SoftwareMapping | undefined) => {
    const fields = FIELDS.flatMap((f) => ((before?.[f] ?? '') === (after?.[f] ?? '') ? [] : [{ field: f, was: before?.[f] ?? '', now: after?.[f] ?? '' }]));
    // The old simulation name stands in the same record, and is a target of its own.
    for (const [t, of] of [[FSW, fields.filter((f) => f.field !== 'simulation')], [SIM, fields.filter((f) => f.field === 'simulation')]] as const) {
      if (of.length) changes.push({ row, lru: device, signalId, source, target: allTargets(p).find((x) => x.id === t.id)!.name!, fields: of });
    }
  };
  for (const { row, signalId, named, given } of rows) {
    const no = (why: string) => refused.push({ row, why });
    if (twice.has(row)) { no(twice.get(row)!); continue; }
    if (!valid.has(signalId)) { no(signalId ? `${device} neither sends nor receives ${signalId}.` : 'No signal_id.'); continue; }
    const message = ownMessage(signalId, named);
    if (message) {
      const own = () => mappings.find((m) => m.device === device && m.signalId === signalId && m.subscriptionId === subscriptionOf(p, message.id, device));
      const before = own() ?? softwareFor({ ...p, mappings }, signalId).find((u) => u.device === device && u.messages.includes(message))?.mapping;
      const next = withOwnMapping({ ...p, mappings }, device, signalId, message.id, given).mappings;
      if (next !== mappings) { mappings = next; noted(row, signalId, named, before, own()); }
      applied++;
      continue;
    }
    const use = useFor(signalId, named);
    if (!use) {
      const sources = usesOf(p, device, signalId).flatMap((u) => (u.subscriptionId === undefined ? [] : [`${u.subscriptionId} (from ${u.source})`]));
      no(named ? `${device} has no source ${named} of ${signalId}.` : `Does not say which source it is for. Give the column subscription: ${sources.join(' or ')}.`);
      continue;
    }
    applied++;
    // What the row takes the place of, also when an earlier row of the file put it there.
    const source = use.subscriptionId ?? use.mapping?.subscriptionId;
    const mine = (m: SoftwareMapping) => m.device === device && m.signalId === signalId && (m === use.mapping || (m.subscriptionId === source && m.frameId === use.mapping?.frameId && m.port === use.mapping?.port));
    const had = mappings.find(mine);
    const next: SoftwareMapping = {
      device, signalId,
      variable: given.variable ?? had?.variable ?? '', type: given.type ?? had?.type ?? '', requirement: given.requirement ?? had?.requirement ?? '',
    };
    const simulation = given.simulation ?? had?.simulation;
    if (simulation) next.simulation = simulation;
    // This form of the file has no column for it.
    if (had?.unit) next.unit = had.unit;
    if (source !== undefined) next.subscriptionId = source;
    Object.assign(next, pathOf(had));
    const empty = !next.variable && !next.type && !next.requirement && !next.simulation && !next.unit;
    // A row that says what is there writes nothing, so that the list stays as it is.
    const same = had ? !empty && mappings.filter(mine).length === 1 && FIELDS.every((f) => (had[f] ?? '') === (next[f] ?? '')) && had.subscriptionId === next.subscriptionId : empty;
    if (same) continue;
    mappings = mappings.filter((m) => !mine(m));
    if (!empty) mappings = [...mappings, next];
    noted(row, signalId, named || undefined, had, empty ? undefined : next);
  }
  return { mappings, applied, skipped: refused.length, refused, changes };
}
