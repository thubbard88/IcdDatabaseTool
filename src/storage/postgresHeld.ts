import { INTEGRATION_KEYS } from '../core/bindings/data';
import type { Content } from '../core/stored/storedProject';
import type { Connection } from './connection';
import { designPart, fromIntegrationRows, integrationChanges, toIntegrationRows, type IntegrationRow } from './postgresIntegration';
import { kindOf, partFrom, positions, recordsOf, tableOf, UNSTORABLE } from './postgresRows';
import { SCHEMA, TABLES } from './postgresTables';

/**
 * The rows of a project as this host knows them, each with the transaction that wrote it (`xmin`). From them it finds out
 * what others wrote since without reading the rest, and writes a row only while it is still the one that was read. What is
 * known here is never wrong, only old: it is what was stored at one moment. See "PostgreSQL" in docs/design/change-sets.md.
 */

export interface KnownRow {
  /** Of a part, how it is stored; of integration data, what it is. */
  kind: string | null;
  record: string;
  copy: number;
  position: number;
  xmin: number;
  /** The record itself. Nobody changes it. */
  value: unknown;
}
export type KnownRows = Record<string, KnownRow[]>;
/** The rows, by table, and what they make up. */
export interface Known {
  rows: KnownRows;
  /** Of each table: see `stampOf`. And of the server: see `SERVER`. */
  stamps: Record<string, string>;
  /** What the parts and their tables hold. */
  design: Content;
  /** Targets, signal bindings and what else is in integration_records. */
  lists: Content;
  /** The form of those, when it is a newer one. */
  newer?: number;
}

export const PARTS = 'project_parts';
export const RECORDS = 'integration_records';
const OF_COLLECTIONS = Object.values(TABLES).map((t) => t.table);
export const tablesIn = (withRecords: boolean) => [PARTS, ...OF_COLLECTIONS, ...(withRecords ? [RECORDS] : [])];

const keyOfRow = (r: Pick<KnownRow, 'kind' | 'record' | 'copy'>, table: string) => (table === RECORDS ? `${r.kind}|${r.record}` : `${r.copy}|${r.record}`);
const byKey = (rows: readonly KnownRow[], table: string) => new Map(rows.map((r) => [keyOfRow(r, table), r]));

// ---------------------------------------------------------------------------
// Stamps

/**
 * Differs whenever a row was written or removed, by whatever means: how many rows there are, and two sums over the transactions
 * that wrote them. With one sum alone, two transactions that began one after the other and ended the other way round could
 * leave it as it was: one row goes down by one, and another one up. The second sum goes by the squares.
 */
const SUMS = `count(*) || ':' || coalesce(sum(x), 0) || ':' || coalesce(sum(((x % 1000003) * (x % 1000003)) % 2147483647), 0)`;
const stampOf = (rows: readonly KnownRow[]): string => {
  let [sum, squares] = [0, 0];
  for (const { xmin } of rows) { sum += xmin; squares += ((xmin % 1000003) ** 2) % 2147483647; }
  return `${rows.length}:${sum}:${squares}`;
};
/**
 * When the server was started. A transaction has a number of one server and one past: after a restore, and on the copy that takes
 * over from a server, another transaction can have the number of one that is known. Each of those starts a server.
 */
export const SERVER = 'extract(epoch from pg_postmaster_start_time())::text';
const stampsQuery = (tables: string[]) => `with p as materialized (select id, xmin::text::bigint as x from ${SCHEMA}.projects where name = $1)
  select 'server' as in_table, ${SERVER} as stamp union all select 'projects', ${SUMS} from p ${tables.map((t) => `union all select '${t}', ${SUMS} from (select xmin::text::bigint as x from ${SCHEMA}.${t} where project_id = (select id from p)) ${t}`).join(' ')}`;
const STAMPS = [false, true].map((x) => stampsQuery(tablesIn(x)));

/** The stamps of all tables at one moment, those of the row in `projects` and of the server too. Reads no content. */
export const stampsNow = async (c: Connection, name: string, withRecords: boolean): Promise<Record<string, string>> =>
  Object.fromEntries((await c.query(STAMPS[Number(withRecords)], [name])).rows.map((r) => [r.in_table as string, r.stamp as string]));
const stampOfProject = (xmin: number) => stampOf([{ xmin } as KnownRow]);
export const sameStamps = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((t) => a[t] === b[t]);
export const stampText = (stamps: Record<string, string>) => Object.keys(stamps).sort().map((t) => stamps[t]).join(' ');

// ---------------------------------------------------------------------------
// Reading

const SOURCE = (t: string) => (t === PARTS ? 'kind, name as record, 0 as copy, 0::double precision as position, xmin::text::bigint as x, value as data' : t === RECORDS ? 'kind, id, 0, 0::double precision, xmin::text::bigint, data'
  : 'null::text, record, copy, position, xmin::text::bigint, data');
/** In one statement, so that all of it is of one moment. `data` only of rows by other transactions than those known. */
const rowsQuery = (tables: string[]) => tables.map((t) => `select '${t}' as in_table, kind, record, copy, position, x::text as xmin, x = any ($2::bigint[]) as known, case when x = any ($2::bigint[]) then null else data::text end as data
  from (select ${SOURCE(t)} from ${SCHEMA}.${t} where project_id = $1) as ${t}(kind, record, copy, position, x, data)`).join(' union all ');

/** The rows of these tables. A transaction is seen whole or not at all, so a row by a known one is known, or the memory is of no use: then nothing is given. */
async function rowsOf(c: Connection, id: string, tables: string[], from?: KnownRows): Promise<KnownRows | undefined> {
  const out: KnownRows = Object.fromEntries(tables.map((t) => [t, []]));
  if (!tables.length) return out;
  const before = Object.fromEntries(tables.map((t) => [t, byKey(from?.[t] ?? [], t)]));
  const by = [...new Set(tables.flatMap((t) => (from?.[t] ?? []).map((r) => r.xmin)))];
  for (const r of (await c.query(rowsQuery(tables), [id, by])).rows as { in_table: string; kind: string | null; record: string; copy: number; position: number; xmin: string; known: boolean; data: string | null }[]) {
    const row = { kind: r.kind, record: r.record, copy: r.copy, position: Number(r.position), xmin: Number(r.xmin) };
    const had = r.known ? before[r.in_table].get(keyOfRow(row, r.in_table)) : undefined;
    if (r.known && had?.xmin !== row.xmin) return undefined;
    out[r.in_table].push(had ?? { ...row, value: r.data === null ? undefined : JSON.parse(r.data) as unknown });
  }
  return out;
}

/** The project that is asked for, `xmin` of its row in `projects`, and the server that said so: see `SERVER`. */
export interface Which { name: string; id: string; xmin: number; server: string }

/** What is stored now, from what is known and what others wrote since. What did not change stays the same object. */
export async function knownNow(c: Connection, which: Which, withRecords: boolean, from?: Known): Promise<Known> {
  const { name, id } = which;
  const tables = tablesIn(withRecords);
  const stamps = from && await stampsNow(c, name, withRecords);
  // The rows that are known are of another past.
  if (stamps && stamps.server !== from.stamps.server) return knownNow(c, which, withRecords);
  const other = stamps ? tables.filter((t) => stamps[t] !== from.stamps[t]) : tables;
  if (from && !other.length) return { ...from, stamps: { ...from.stamps, projects: stampOfProject(which.xmin) } };
  const read = await rowsOf(c, id, other, from?.rows);
  if (!read) return knownNow(c, which, withRecords);
  const rows = { ...from?.rows, ...read };
  const parts = new Map((from?.rows[PARTS] ?? []).map((r) => [r.record, r]));
  const design = Object.fromEntries(rows[PARTS].map((part) => {
    const { record, kind, value } = part;
    if (kind === 'value') return [record, value];
    const table = tableOf(record);
    return [record, from && !(table in read) && parts.get(record)?.kind === kind ? from.design[record] : partFrom(record, kind as Parameters<typeof partFrom>[1], rows[table])];
  }));
  const { lists, newer } = from && !(RECORDS in read) ? from : fromIntegrationRows((rows[RECORDS] ?? []).map((r) => ({ kind: r.kind!, id: r.record, value: r.value })));
  return { rows, stamps: { server: which.server, ...stamps, ...Object.fromEntries(Object.entries(read).map(([t, x]) => [t, stampOf(x)])), projects: stampOfProject(which.xmin) }, design, lists, newer };
}

// ---------------------------------------------------------------------------
// Writing

interface Put { row: KnownRow; text: string | null; was?: KnownRow }
/** What a save writes to a table, and what is in it then. */
export interface TableEdit { table: string; gone: KnownRow[]; put: Put[]; next: KnownRow[] }

const textOf = (value: unknown): string => JSON.stringify(value);
/** A revision has what it belongs to beside it, put together anew each time. */
const sameValue = (a: unknown, b: unknown, revised: boolean): boolean => {
  if (a === b) return true;
  if (revised) { const [x, y] = [a, b] as { of: string; revision: unknown }[]; if (x.of === y.of && x.revision === y.revision) return true; }
  return textOf(a) === textOf(b);
};

function editOf(table: string, had: KnownRow[], next: Omit<KnownRow, 'xmin'>[], revised = false): TableEdit | undefined {
  const [before, wanted] = [byKey(had, table), new Set(next.map((r) => keyOfRow(r, table)))];
  const put: Put[] = [];
  const rows = next.map((r): KnownRow => {
    const was = before.get(keyOfRow(r, table));
    // From here on the objects of whoever saves are those that are known, so that the next look at them is short.
    if (was && was.kind === r.kind && was.position === r.position && sameValue(was.value, r.value, revised)) return was.value === r.value ? was : { ...was, value: r.value };
    const row = { ...r, xmin: 0 };
    put.push({ row, was, text: r.value === undefined ? null : textOf(r.value) });
    return row;
  });
  const gone = had.filter((r) => !wanted.has(keyOfRow(r, table)));
  return { table, gone, put, next: rows };
}

/**
 * What has to be written so that `content` is stored: only rows that say something else. `but` are parts that no save writes.
 * What is in a newer form stays as it is.
 */
export function editsFor(from: Known, content: Content, but: ReadonlySet<string> = new Set()): TableEdit[] {
  const design = designPart(content);
  const out: (TableEdit | undefined)[] = [];
  const had = new Map(from.rows[PARTS].map((r) => [r.record, r]));
  const parts = Object.entries(design).filter(([name]) => !but.has(name)).map(([record, value]) => {
    const was = had.get(record);
    const kind = was && value === from.design[record] ? was.kind! : kindOf(record, value);
    return { kind, record, copy: 0, position: 0, value: kind === 'value' ? value : undefined };
  });
  out.push(editOf(PARTS, from.rows[PARTS].filter((r) => !but.has(r.record)), parts));
  for (const [name, { table, form }] of Object.entries(TABLES)) {
    if (but.has(name)) continue;
    const rows = from.rows[table];
    const inTable = (had.get(name)?.kind ?? 'value') !== 'value';
    if (design[name] === from.design[name] && (inTable || !rows.length)) continue;
    const records = recordsOf(name, design[name]);
    const before = byKey(rows, table);
    const places = positions(records.map((r) => before.get(`${r.copy}|${r.record}`)?.position));
    out.push(editOf(table, rows, records.map((r, i) => ({ ...r, kind: null, position: places[i] })), form === 'revised'));
  }
  if (from.newer === undefined && INTEGRATION_KEYS.some((k) => content[k] !== from.lists[k])) out.push(ofIntegration(from.rows[RECORDS] ?? [], content));
  return out.filter((x) => x !== undefined && (x.gone.length > 0 || x.put.length > 0)) as TableEdit[];
}

const listsIn = (content: Content): Content => Object.fromEntries(INTEGRATION_KEYS.flatMap((k) => (content[k] === undefined ? [] : [[k, content[k]]])));

function ofIntegration(rows: KnownRow[], content: Content): TableEdit {
  const text = (r: KnownRow): IntegrationRow => ({ kind: r.kind!, id: r.record, data: textOf(r.value) });
  const stored = rows.map(text);
  const next = toIntegrationRows(content, stored);
  const { gone, put } = integrationChanges(stored, next);
  const before = byKey(rows, RECORDS);
  const keyed = (r: IntegrationRow) => `${r.kind}|${r.id}`;
  const [away, written] = [new Set(gone.map(keyed)), new Map(put.map((r): [string, Put] => [keyed(r), { row: { kind: r.kind, record: r.id, copy: 0, position: 0, xmin: 0, value: JSON.parse(r.data) as unknown }, text: r.data, was: before.get(keyed(r)) }]))];
  return {
    table: RECORDS, gone: rows.filter((r) => away.has(keyOfRow(r, RECORDS))), put: [...written.values()],
    // Rows of a kind that is not known here stay.
    next: [...rows.filter((r) => { const k = keyOfRow(r, RECORDS); return !away.has(k) && !written.has(k); }), ...[...written.values()].map((p) => p.row)],
  };
}

/** Names the first record with text that the database would refuse. */
export function unstorableIn(edits: TableEdit[]): string | undefined {
  for (const { table, put } of edits) {
    const bad = put.find((p) => UNSTORABLE.test(textOf(p.row.record)) || (p.text !== null && UNSTORABLE.test(p.text)))?.row;
    if (bad) return table === PARTS ? bad.record : `${table === RECORDS ? bad.kind : Object.entries(TABLES).find(([, t]) => t.table === table)![0]} ${bad.record}`;
  }
  return undefined;
}

/** Another program wrote a row since it was read, past the lock on the project, as SQL by hand does. Nothing is kept of the transaction. */
export class Overtaken extends Error {}

type Column = [name: string, type: string, of: (p: Put) => unknown];
const DATA: Column = ['data', 'json', (p) => p.text];
const COPY: Column = ['copy', 'integer', (p) => p.row.copy];
const columnsOf = (table: string): { key: Column[]; set: Column[] } => (table === PARTS ? { key: [['name', 'text', (p) => p.row.record]], set: [['kind', 'text', (p) => p.row.kind], ['value', 'json', (p) => p.text]] }
  : table === RECORDS ? { key: [['kind', 'text', (p) => p.row.kind], ['id', 'text', (p) => p.row.record]], set: [DATA] }
    : { key: [['record', 'text', (p) => p.row.record], COPY], set: [['position', 'double precision', (p) => p.row.position], DATA] });

/**
 * Writes the edits. A row is replaced or removed only while it is the one that was read, and a new one only where there is none:
 * otherwise it is `Overtaken`, or the server says so. First what goes, then what changes, then what is new, as the protection of a
 * governed project looks at the whole after each statement: a list of names comes after the format that it needs.
 */
export async function writeEdits(c: Connection, id: string, edits: TableEdit[]): Promise<void> {
  for (const { table, gone, put } of edits) {
    const { key, set } = columnsOf(table);
    const at = `${SCHEMA}.${table}`;
    const run = async (rows: Put[], columns: Column[], sql: (from: string) => string) => {
      if (!rows.length) return;
      const from = `unnest(${columns.map(([, type], i) => `$${i + 2}::${type}[]`).join(', ')}) as n(${columns.map(([name]) => name).join(', ')})`;
      const done = (await c.query(`${sql(from)} returning ${key.map(([name]) => `t.${name}`).join(', ')}, t.xmin::text as by`, [id, ...columns.map(([, , of]) => rows.map(of))])).rows;
      if (done.length !== rows.length) throw new Overtaken();
      const named = (values: unknown[]) => JSON.stringify(values);
      const by = new Map(done.map((r) => [named(key.map(([name]) => r[name])), Number(r.by)]));
      for (const p of rows) p.row.xmin = by.get(named(key.map(([, , of]) => of(p))))!;
    };
    const read: Column = ['read', 'text', (p) => String(p.was!.xmin)];
    const same = `t.project_id = $1 and ${key.map(([name]) => `t.${name} = n.${name}`).join(' and ')} and t.xmin::text = n.read`;
    await run(gone.map((row) => ({ row: { ...row }, was: row, text: null })), [...key, read], (from) => `delete from ${at} t using ${from} where ${same}`);
    await run(put.filter((p) => p.was), [...key, ...set, read], (from) => `update ${at} t set ${set.map(([name]) => `${name} = n.${name}`).join(', ')} from ${from} where ${same}`);
    const names = [...key, ...set].map(([name]) => name).join(', ');
    await run(put.filter((p) => !p.was), [...key, ...set], (from) => `insert into ${at} as t (project_id, ${names}) select $1, ${names} from ${from}`);
  }
}

/** What is stored after these edits, `content` being all of it, and `xmin` that of the row in `projects`. */
export function knownAfter(from: Known, edits: TableEdit[], content: Content, xmin: number): Known {
  const next = Object.fromEntries(edits.map((e) => [e.table, e.next]));
  return {
    rows: { ...from.rows, ...next }, stamps: { ...from.stamps, ...Object.fromEntries(Object.entries(next).map(([t, rows]) => [t, stampOf(rows)])), projects: stampOfProject(xmin) },
    design: designPart(content), lists: from.newer === undefined ? listsIn(content) : from.lists, newer: from.newer,
  };
}

/** The content with the very lists of `before` wherever each record in them is the same object, for whoever compares by objects. */
export function withListsOf(before: Content, content: Content): Content {
  return Object.fromEntries(Object.entries(content).flatMap(([k, x]) => {
    if (x === undefined) return [];
    const had = before[k];
    return [[k, Array.isArray(x) && Array.isArray(had) && x.length === had.length && x.every((y, i) => y === had[i]) ? had : x]];
  }));
}
