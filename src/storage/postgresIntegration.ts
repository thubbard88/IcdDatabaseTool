import { byId, INTEGRATION_KEYS, type IntegrationKey } from '../core/bindings/data';
import { INTEGRATION_FORMAT, markerFor, needed, SYMBOLS_FORMAT } from './integrationFiles';
import type { Content } from '../core/stored/storedProject';

/**
 * Maps integration data to the rows of `integration_records` and back. Pure: no
 * database here. As in a folder (integrationFiles.ts), data in a format newer
 * than is known here is neither read, written nor removed, and the design opens
 * all the same. Who last changed a record is in `last_changed`, with the rest.
 */

export interface IntegrationRow {
  kind: string;
  id: string;
  /** JSON text. */
  data: string;
}
/** The same with the record itself in place of its text. */
export interface ReadRow { kind: string; id: string; value: unknown }
const readRow = (r: IntegrationRow | ReadRow): unknown => ('value' in r ? r.value : JSON.parse(r.data));

export const KINDS: Record<IntegrationKey, string> = { targets: 'target', signalBindings: 'signalBinding', configurations: 'configuration', symbolLists: 'symbolList' };
const NAMES: Record<IntegrationKey, string> = { targets: 'targets', signalBindings: 'signal bindings', configurations: 'configurations', symbolLists: 'lists of names' };
/** The row that says in which format the rows are. */
const MARKER = { kind: 'format', id: 'integration' };

export const holdsIntegration = (content: object): boolean => INTEGRATION_KEYS.some((k) => !!(content as Content)[k]);
const ofIntegration = (mark: string) => (INTEGRATION_KEYS as readonly string[]).includes(mark.split('/')[0]);

/** What the other tables and parts hold: everything but integration data. */
export function designPart(content: Content): Content {
  const { integrationNewer: _newer, targets: _t, signalBindings: _b, configurations: _c, symbolLists: _s, ...rest } = content;
  return rest;
}

/** Takes the marks of integration records out of who changed what, and gives them separately. */
export function apartMarks(content: Content): { content: Content; marks: Content } {
  const all = Object.entries((content.lastChanged ?? {}) as Content);
  const marks = Object.fromEntries(all.filter(([k]) => ofIntegration(k)));
  if (!Object.keys(marks).length) return { content, marks };
  return { content: { ...content, lastChanged: Object.fromEntries(all.filter(([k]) => !ofIntegration(k))) }, marks };
}

/** The lists that the rows make up, or the newer format they are in. */
export function fromIntegrationRows(rows: (IntegrationRow | ReadRow)[]): { lists: Content; newer?: number } {
  const marker = rows.find((r) => r.kind === MARKER.kind);
  if (marker) {
    const format = (readRow(marker) as { format?: unknown } | null)?.format;
    if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) throw new Error('The format of the software endpoints, signal bindings and configurations in the database: expected a whole number from 1 up.');
    if (format > INTEGRATION_FORMAT) return { lists: {}, newer: format };
  }
  const lists: Content = {};
  for (const key of INTEGRATION_KEYS) {
    const list = rows.filter((r) => r.kind === KINDS[key]).map((r) => readRow(r) as { id: string });
    if (list.length) lists[key] = byId(list);
  }
  return { lists };
}

/**
 * The rows for the lists of this content. The row of the format is made with the first of them, stays, and rises as in a
 * folder. With one exception: it goes down again when the last list of names is removed, because form 1 of the
 * protection (postgresProtection.ts) takes no number above 2, and the project could never be governed there otherwise. The
 * protection from form 2 on holds a governed project to the same: no other step down.
 */
export function toIntegrationRows(content: Content, stored: IntegrationRow[]): IntegrationRow[] {
  const rows = INTEGRATION_KEYS.flatMap((key) => {
    const seen = new Set<string>();
    return ((content[key] ?? []) as { id: string }[]).map((x) => {
      // The database has a row for an ID, and could keep only one of the two.
      if (seen.has(x.id)) throw new Error(`Nothing was written. Two ${NAMES[key]} have the ID ${x.id}.`);
      seen.add(x.id);
      return { kind: KINDS[key], id: x.id, data: JSON.stringify(x) };
    });
  });
  const had = stored.find((r) => r.kind === MARKER.kind);
  const bindings = (content.signalBindings ?? []) as object[];
  const lists = !!(content.symbolLists as unknown[] | undefined)?.length;
  const held = had && !lists && (JSON.parse(had.data) as { format: number }).format === SYMBOLS_FORMAT ? JSON.stringify({ ...JSON.parse(had.data), format: needed(bindings) }) : had?.data;
  const marker = had || rows.length ? { ...(had ?? MARKER), data: markerFor(held, bindings, JSON.stringify, lists) } : undefined;
  return marker ? [marker, ...rows] : rows;
}

/** What to write so that the table holds `next`. Rows of a kind that is not known here are left alone. */
export function integrationChanges(stored: IntegrationRow[], next: IntegrationRow[]): { gone: IntegrationRow[]; put: IntegrationRow[] } {
  const key = (r: IntegrationRow) => JSON.stringify([r.kind, r.id]);
  const now = new Map(stored.map((r) => [key(r), r.data]));
  const wanted = new Set(next.map(key));
  const known = new Set(Object.values(KINDS));
  return { gone: stored.filter((r) => known.has(r.kind) && !wanted.has(key(r))), put: next.filter((r) => now.get(key(r)) !== r.data) };
}
