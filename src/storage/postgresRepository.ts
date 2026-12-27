import type { Answer, AuditSaid, Governed, GovernedAct, Question } from '../core/model/governed';
import type { Baseline } from '../core/model/types';
import type { InstanceDesign } from '../core/instances/types';
import type { StoredProject, Content } from '../core/stored/storedProject';
import { tidied } from '../core/bindings/data';
import type { Connection } from './connection';
import { NoHistory, readMark, releasedOf } from './governedHistory';
import { checkFormat } from './jsonFiles';
import { named } from '../core/stored/names';
import { holdsDiscretes, holdsPaths, needsOf, needWords, NEEDS_FROM, KNOWN_NEEDS, readNeeds, type Need } from './newerForms';
import { same } from '../core/diff';
import { opened } from '../core/stored/records';
import { deepText, LIMITS, RECORD_PARTS, said, tell, tooDeep, tooLong, workingCopy } from '../core/stored/acts';
import { ActRefused, answerTo, asGoverned, carryOut, editsIn, governedOf as governedBy, isGoverned, NO_RIGHT, numbersOf, perform, standingOf, type Standing as Stands } from './postgresGoverned';
import { apartMarks, designPart, fromIntegrationRows, holdsIntegration, integrationChanges, toIntegrationRows, type IntegrationRow } from './postgresIntegration';
import { editsFor, knownAfter, knownNow, Overtaken, sameStamps, SERVER, stampsNow, stampText, unstorableIn, withListsOf, writeEdits, type Known, type TableEdit } from './postgresHeld';
import { fromRows, partChanges, plain, revisionOf, rowChanges, summedOf, toParts, toRows, unknownIn, unstorable, type Part, type Row, type Rows, type Summed } from './postgresRows';
import { NEEDS_TAKEN } from './protection/needs';
import { GOVERNED, GOVERNED_FROM, TAKES_DISCRETES, TAKES_LISTS } from './postgresProtection';
import { RECORDS_FROM, SCHEMA, STEPS, TABLES, TABLES_FORMAT, TABLES_NEEDED } from './postgresTables';
import { changeByWhole } from './byWhole';
import { ConflictError, EMPTY, UnreachableError, unknownAccess, type Access, type Changed, type ChangeOptions, type Progress, type ProjectRepository, RefusedError, type Stored as StoredAs, unsure, type Work } from './repository';

type Stored = StoredAs<StoredProject>;

/**
 * Keeps projects as rows in a PostgreSQL database (postgresTables.ts), any
 * number of them side by side, told apart by name.
 *
 * A save reads what is stored, refuses when that is not what the edits were
 * made on, and writes only the rows that differ, all in one transaction. The
 * revision is worked out from the rows each time and is not kept in the
 * database: so a change made with SQL, by a script or by hand, counts like any
 * other and is never written over unseen.
 *
 * `change` does the same without reading what it knows already (postgresHeld.ts).
 */

/** Asked before the save that makes the table for integration data. */
export const NEW_TABLE = 'Software endpoints, signal bindings and configurations need a new table in the database. This save makes it, which needs the account that created the tables. Everyone who uses this database has to update ICD Workbench, as older versions do not open any project in it afterwards. Back it up first.';
/** A save that needs a table which the database does not have yet. */
class NoTable extends Error {}

export type { Connection };

export interface PostgresOptions {
  /** Opens a connection. Asked again after one was lost. */
  connect: () => Promise<Connection>;
  /** The account, for messages. */
  user: string;
  /** How often to look for changes by others. */
  pollMs?: number;
}

/** The database can be reached, but has no tables for the workbench yet, or older ones. */
export class NotSetUpError extends Error {}
export { RefusedError };

/** Why the last event could not be read. What the files of a release say names no server and no account. */
export function noMark(e: unknown): AuditSaid {
  const detail = e instanceof Error ? e.message : String(e);
  if (e instanceof NoHistory) return { missing: detail };
  if (e instanceof RefusedError) return { missing: 'The database did not accept the connection.', detail };
  if (e instanceof UnreachableError) return { missing: 'The database could not be reached.', detail };
  return (e as { code?: string } | undefined)?.code === '42501' ? { missing: 'The account may not read the audit history.', detail } : { missing: 'The audit history could not be read from the database.', detail };
}

/**
 * Form of the records in a project, numbered as for the folder. There was no 3 here: that one splits files, and a
 * database has a row for each commit and release anyway.
 */
const FORMAT = 4;
/**
 * That of a project in which a flight software variable has a unit of its own, a physical path, or the mark that it has
 * none. The rows are the same, and so are the tables, but a version that does not know the unit would take the variable
 * to be in the unit of the ICD, and one that does not know paths would take two variables for one, so it is kept out of
 * this one project. One without any of these stays in the form before, which older versions open.
 */
const FORMAT_NEWER = 5;
/** Asked before the save that is the first to store one. */
export const NEW_VARIABLES = 'A flight software variable of this project now states a unit of its own, or the physical path it is for. Versions of ICD Workbench that do not know this would take the variable to be in the unit of the ICD, or two variables for two paths to be one, so after this save they no longer open this project. Everybody who works on it has to update. Other projects in the database stay as they are.';

/**
 * That of a project in which a flight software variable is one of a discrete (#338). Its record has no signal, which every
 * version before asks for: such a project would be shut to them without a reason. The rows and the tables are the same.
 */
const FORMAT_DISCRETES = 6;
/** Asked before the save that is the first to store one. */
export const NEW_DISCRETES = 'This project now holds a flight software variable of a discrete. Earlier versions of ICD Workbench cannot read one, so after this save they no longer open this project. Everybody who works on it has to update. Other projects in the database stay as they are.';
/** Why a governed project cannot hold something yet. */
const oldRules = (what: string, out: string) => `Nothing was written. The protection of governed projects in this database is of an older form, which does not take ${what}. Ask the administrator of the database to bring it up to date, with the script of "icd-workbench govern update". Or ${out}. Your edits are still in the workbench.`;
/** The lowest form that the variables of a project can be stored in. */
const formOfVariables = (content: object) => (holdsDiscretes(content) ? FORMAT_DISCRETES : holdsPaths(content) ? FORMAT_NEWER : FORMAT);

/**
 * That of a project which says by name what is in it that earlier versions do not know (newerForms.ts), such as a release
 * policy (#403). The names are in the part `needs`, and are read together with the number. No part of the project itself.
 */
const FORMAT_NEEDS = NEEDS_FROM;
const NEEDS = 'needs';
/** Asked before the save that is the first to store one of these. */
export const newNeeds = (names: readonly string[]): string => names.map((n) => { const { what, harm } = needWords(n); return `This project now holds ${what}. Earlier versions of ICD Workbench ${harm}, so after this save they no longer open this project. Everybody who works on it has to update. Other projects in the database stay as they are.`; }).join('\n\n');
/** The lowest form that a project can be stored in, which needs these. */
const formNeeded = (content: object, needs: readonly string[]) => (needs.length ? FORMAT_NEEDS : formOfVariables(content));
/** What a project is stored in with this content. It never goes back: what needed a name may still be asked for. */
function raised(held: Pick<Held, 'format' | 'needs'>, target: object): Pick<Held, 'format' | 'needs'> {
  const needs = needsOf(target, held.needs);
  return { format: Math.max(held.format, formNeeded(target, needs)), needs };
}
/** Whether the server of a governed project takes a name from a save. A release policy comes by an act of its own. */
const takesNeed = (protection: number, name: string) => name !== 'release-policy' && protection >= NEEDS_TAKEN[name as Need];
/** What goes into the parts: the content, and from that form on what it needs. */
const withNeeds = (content: Content, format: number, needs: readonly string[]): Content => (format < FORMAT_NEEDS ? content : { ...content, [NEEDS]: needs });
const NEEDS_AT = `The parts of the project at ${NEEDS}`;

const sqlState = (e: unknown) => (e as { code?: unknown }).code;
const TABLE_NAMES = Object.values(TABLES).map((t) => t.table);

/** Turns away what this version cannot work with. Gives the form of the tables, 0 when there are none. */
export async function tablesFormat(c: Connection): Promise<number> {
  // Not to_regclass: it answers from the memory of the connection, which does not know what another one made while this one waited.
  const there = (await c.query("select exists (select 1 from pg_catalog.pg_class t join pg_catalog.pg_namespace s on s.oid = t.relnamespace where s.nspname = $1 and t.relname = 'meta') as there", [SCHEMA])).rows[0].there;
  const format = there ? ((await c.query(`select format from ${SCHEMA}.meta`)).rows[0]?.format as number | undefined) ?? 0 : 0;
  if (format > TABLES_FORMAT) throw new Error(`The tables are in format ${format}, made by a newer version of ICD Workbench. This version knows formats up to ${TABLES_FORMAT}, so it leaves the database alone. Update the extension to open it.`);
  return format;
}

/** Gives the form of the tables. */
async function needTables(c: Connection): Promise<number> {
  const format = await tablesFormat(c);
  if (format < TABLES_NEEDED) {
    throw new NotSetUpError(`${format ? `The tables are in format ${format}, from an older version of ICD Workbench, and have to be brought up to date.` : 'The database has no tables for ICD Workbench yet.'} Run "ICD Workbench: Connect to Database".`);
  }
  return format;
}

/** Runs work in a transaction that is undone as a whole when any of it fails. */
async function transaction<T>(c: Connection, mode: string, work: () => Promise<T>): Promise<T> {
  // Someone who stops half way, or goes to sleep, does not keep the others out for long.
  // The path is that of the connection (postgresDriver.ts) once more, whatever was set on it since.
  await c.query(`begin ${mode}; set local search_path = pg_catalog, pg_temp; set local lock_timeout = '10s'; set local idle_in_transaction_session_timeout = '60s'`);
  let result: T;
  try {
    result = await work();
  } catch (e) {
    // On a connection that is gone there is nobody to tell: the server undoes the work when it notices.
    if (e instanceof UnreachableError) c.close();
    else await c.query('rollback').catch(() => c.close());
    throw e;
  }
  try {
    await c.query('commit');
  } catch (e) {
    if (!(e instanceof UnreachableError)) throw e;
    throw unsure(new UnreachableError('The connection was lost while the save was being confirmed, so it is not known whether it was stored. Save again: if it was, nothing is written twice.'), 'The connection was lost while it was being confirmed.');
  }
  return result;
}

const READ = 'isolation level repeatable read read only';
const WRITE = 'isolation level repeatable read';
/** Whoever waited for the lock on the project goes on with what is there then, in place of failing as its view is older. */
const WRITE_ON = 'isolation level read committed';

/** The steps that are missing, within a transaction. */
async function addSteps(c: Connection): Promise<void> {
  // Two people at once: the second finds the work done.
  await c.query(`select pg_advisory_xact_lock(hashtext('${SCHEMA}'))`);
  const missing = STEPS.slice(await tablesFormat(c));
  for (const step of missing) await c.query(step);
  // New tables and views are open until the protection of governed projects has gone over them too.
  if (missing.length && (await c.query('select to_regclass($1) is not null as there', [`${GOVERNED}.meta`])).rows[0].there) await c.query(`select ${GOVERNED}.protect()`);
}

/** Makes the tables, or brings them up to date. Does nothing when they are. */
export async function setUpTables(c: Connection): Promise<void> {
  await transaction(c, '', () => addSteps(c));
}

export async function tablesReady(c: Connection): Promise<boolean> {
  return (await tablesFormat(c)) === TABLES_FORMAT;
}

/** The names of the projects in the database. */
export async function projectNames(c: Connection): Promise<string[]> {
  return (await c.query(`select name from ${SCHEMA}.projects order by name`)).rows.map((r) => r.name as string);
}

const READ_ROWS = TABLE_NAMES.map((t) => `select '${t}' as in_table, record, copy, position, data::text as data from ${SCHEMA}.${t} where project_id = $1`).join(' union all ');

/**
 * The table of integration data came with form 4, which a database has only once something needed it. `tables` is the form that
 * was read in this transaction. No table goes away, so with that one nothing is asked, as others may be waiting for the lock.
 */
const hasRecords = async (c: Connection, tables = 0) => tables >= RECORDS_FROM || (await c.query('select to_regclass($1) is not null as there', [`${SCHEMA}.integration_records`])).rows[0].there as boolean;

/** `marks` are those of integration records that are not read here, which a save puts back. */
interface Held { id: string; format: number; needs: readonly string[]; content: Content; parts: Part[]; rows: Rows; records: IntegrationRow[]; newer?: number; marks: Content; standing?: Standing }

/** Its rows are seen, and it is governed, without a right for this account. */
class NoRight extends Error {}
interface Head { id: string; format: number; xmin: number; server: string; standing?: Standing }

const HEAD = `select p.id, p.format, p.xmin::text as xmin, ${SERVER} as server, (select n.value::text from ${SCHEMA}.project_parts n where n.project_id = p.id and n.name = '${NEEDS}') as needs from ${SCHEMA}.projects p where p.name = $1`;
/** Only a project whose form is known, so that no other is ever locked: the number, and each name. */
const IS_KNOWN = `and p.format % ${GOVERNED_FROM} <= ${FORMAT_NEEDS} and not exists (select 1 from ${SCHEMA}.project_parts n, json_array_elements_text(case json_typeof(n.value) when 'array' then n.value else '[""]' end) as x where n.project_id = p.id and n.name = '${NEEDS}' and x = any ($2::text[]) is not true)`;

/** How it stands, with what the server recorded of its releases. */
interface Standing extends Stands { released: Record<string, number | null> }
async function wholeStanding(c: Connection, name: string): Promise<Standing | undefined> {
  const standing = await standingOf(c, name);
  return standing && { ...standing, released: standing.releases ? await releasedOf(c, standing.project) : {} };
}
const governedOf = (s: Standing): Governed => ({ ...governedBy(s), released: s.released });

/** The project itself, without what is in it. */
async function headOf(c: Connection, name: string, lock = ''): Promise<Head | undefined> {
  const standing = await wholeStanding(c, name);
  // Only who may edit can lock the row. The functions of a governed project lock it by themselves.
  const locked = lock && !(standing && !standing.mayEdit) ? (await c.query(`${HEAD} ${IS_KNOWN} ${lock} of p`, [name, KNOWN_NEEDS])).rows[0] : undefined;
  const project = (locked ?? (await c.query(HEAD, [name])).rows[0]) as { id: string; format: number; xmin: string; server: string; needs: string | null } | undefined;
  if (!project) return undefined;
  let { format } = project;
  if (isGoverned(format)) {
    if (!standing) throw new NoRight(NO_RIGHT);
    format -= GOVERNED_FROM;
  }
  // Before the rest: records in a newer form may make no sense here.
  checkFormat(format, 'The format of the project', FORMAT_NEEDS);
  // The row is as it is now, but where this one waited for it, another table was read as it stood before. Asked again, with the lock.
  if (locked && project.needs === null && format >= FORMAT_NEEDS) project.needs = (await c.query(HEAD, [name])).rows[0].needs as string | null;
  readNeeds(project.needs === null ? undefined : JSON.parse(project.needs), format, NEEDS_AT);
  // It was made, or mended, between the two questions.
  if (lock && !locked && !(standing && !standing.mayEdit)) return headOf(c, name, lock);
  return { id: project.id, format, xmin: Number(project.xmin), server: project.server, standing };
}

/** The project as `change`, `load` and the watch work with it. `sum` is of its content, once somebody asked for the revision. */
interface Seen extends Head { known: Known; needs: readonly string[]; content: Content; marks: Content; sum?: Summed; before?: Summed }

function seenAs(head: Head, known: Known, before?: Seen): Seen {
  // Once more: while this one waited for the lock, somebody can have stored what is not known here.
  const { [NEEDS]: said, ...design } = known.design;
  const needs = readNeeds(said, head.format, NEEDS_AT);
  const { content, marks } = known.newer === undefined ? { content: design, marks: {} } : apartMarks(design);
  const whole = { ...content, ...known.lists, ...(known.newer === undefined ? {} : { integrationNewer: known.newer }) };
  return { ...head, known, needs, marks, content: head.standing ? asGoverned(whole, head.standing) : whole, before: before && (before.sum ?? before.before) };
}
/** With `from`, only what others wrote since is read. */
async function see(c: Connection, name: string, tables: number, lock = '', from?: Seen): Promise<Seen | undefined> {
  const head = await headOf(c, name, lock);
  if (!head) return undefined;
  const known = from?.id === head.id ? from : undefined;
  return seenAs(head, await knownNow(c, { name, ...head }, await hasRecords(c, tables), known?.known), known);
}
function revisionSeen(seen: Seen): string {
  seen.sum ??= summedOf(seen.standing ? { ...seen.content, ' governed': numbersOf(seen.standing) } : seen.content, seen.before);
  return seen.sum.revision;
}
/** A right that is taken away changes no row of the project, but it is an event. */
const stampWith = (stamps: Record<string, string>, standing: Stands | undefined) => (standing ? `${stampText(stamps)}:${standing.events}` : stampText(stamps));

async function read(c: Connection, name: string, tables: number, lock = ''): Promise<Held | undefined> {
  const project = await headOf(c, name, lock);
  if (!project) return undefined;
  const { standing } = project;
  const parts = (await c.query(`select name, kind, value::text as value from ${SCHEMA}.project_parts where project_id = $1`, [project.id])).rows as unknown as Part[];
  const rows: Rows = Object.fromEntries(TABLE_NAMES.map((t) => [t, []]));
  for (const r of (await c.query(READ_ROWS, [project.id])).rows as unknown as (Row & { in_table: string })[]) {
    rows[r.in_table].push({ record: r.record, copy: r.copy, position: Number(r.position), data: r.data });
  }
  const records = (await hasRecords(c, tables))
    ? (await c.query(`select kind, id, data::text as data from ${SCHEMA}.integration_records where project_id = $1`, [project.id])).rows as unknown as IntegrationRow[] : [];
  const { lists, newer } = fromIntegrationRows(records);
  const { [NEEDS]: said, ...design } = fromRows(parts, rows);
  const needs = readNeeds(said, project.format, NEEDS_AT);
  const { content, marks } = newer === undefined ? { content: design, marks: {} } : apartMarks(design);
  const whole = { ...content, ...lists, ...(newer === undefined ? {} : { integrationNewer: newer }) };
  return { id: project.id, format: project.format, needs, content: standing ? asGoverned(whole, standing) : whole, parts, rows, records, newer, marks, standing };
}

/** Marks of integration records in a newer form were not given out, and stay. */
const withMarks = (content: Content, marks: Content): Content => (Object.keys(marks).length ? { ...content, lastChanged: { ...(content.lastChanged as Content | undefined), ...marks } } : content);

/** A release policy is kept to the letter, in whatever words SQL or a newer version wrote it, for as long as it says the same. */
const asItStands = (part: Part, held: Part[]): Part => {
  const was = part.name === 'releasePolicy' ? held.find((x) => x.name === part.name && x.kind === 'value') : undefined;
  return was && JSON.stringify(JSON.parse(was.value!)) === part.value ? was : part;
};

/** `form` is what the project is stored in by then. */
async function write(c: Connection, id: string, held: Pick<Held, 'parts' | 'rows' | 'records' | 'newer' | 'marks'>, content: Content, form: Pick<Held, 'format' | 'needs'>): Promise<void> {
  const design = withNeeds(withMarks(designPart(content), held.marks), form.format, form.needs);
  const parts = toParts(design).map((p) => asItStands(p, held.parts));
  const rows = toRows(design, held.rows);
  // Rows in a newer format stay as they are.
  const records = held.newer === undefined ? toIntegrationRows(content, held.records) : held.records;
  const bad = unstorable([...parts, ...records.map((r): Part => ({ name: `${r.kind} ${r.id}`, kind: 'value', value: r.data }))], rows);
  if (bad) throw new Error(`Nothing was written. ${bad} ${NOT_STORABLE}`);
  const p = partChanges(held.parts, parts);
  if (p.gone.length) await c.query(`delete from ${SCHEMA}.project_parts where project_id = $1 and name = any ($2::text[])`, [id, p.gone.map((x) => x.name)]);
  if (p.put.length) {
    await c.query(`insert into ${SCHEMA}.project_parts (project_id, name, kind, value) select $1, * from unnest($2::text[], $3::text[], $4::json[])
      on conflict (project_id, name) do update set kind = excluded.kind, value = excluded.value`, [id, p.put.map((x) => x.name), p.put.map((x) => x.kind), p.put.map((x) => x.value)]);
  }
  for (const table of TABLE_NAMES) {
    const { gone, put } = rowChanges(held.rows[table] ?? [], rows[table]);
    if (gone.length) {
      await c.query(`delete from ${SCHEMA}.${table} where project_id = $1 and (record, copy) in (select * from unnest($2::text[], $3::integer[]))`, [id, gone.map((r) => r.record), gone.map((r) => r.copy)]);
    }
    if (put.length) {
      await c.query(`insert into ${SCHEMA}.${table} (project_id, record, copy, position, data) select $1, * from unnest($2::text[], $3::integer[], $4::double precision[], $5::json[])
        on conflict (project_id, record, copy) do update set position = excluded.position, data = excluded.data`,
      [id, put.map((r) => r.record), put.map((r) => r.copy), put.map((r) => r.position), put.map((r) => r.data)]);
    }
  }
  const { gone, put } = integrationChanges(held.records, records);
  if (gone.length) {
    await c.query(`delete from ${SCHEMA}.integration_records where project_id = $1 and (kind, id) in (select * from unnest($2::text[], $3::text[]))`, [id, gone.map((r) => r.kind), gone.map((r) => r.id)]);
  }
  if (put.length) {
    await c.query(`insert into ${SCHEMA}.integration_records (project_id, kind, id, data) select $1, * from unnest($2::text[], $3::text[], $4::json[])
      on conflict (project_id, kind, id) do update set data = excluded.data`, [id, put.map((r) => r.kind), put.map((r) => r.id), put.map((r) => r.data)]);
  }
}

/** What identifies the content that is held. Of a governed project the rules, decisions and commits it was read with belong to it. */
const revisionHeld = (held: Held): string => (held.standing ? revisionGoverned(held.content, held.standing) : revisionOf(held.content));
const revisionGoverned = (content: Content, standing: Standing): string => revisionOf({ ...content, ' governed': numbersOf(standing) });

/** The parts that no save writes in a governed project. */
const KEPT_BY_SERVER: ReadonlySet<string> = new Set(RECORD_PARTS);
const RECORD_TABLES = new Set<string>(RECORD_PARTS.flatMap((k) => (Object.hasOwn(TABLES, k) ? [TABLES[k].table] : [])));
/** Without the records, which no save writes in a governed project. */
const withoutRecords = (held: Held): Held => ({
  ...held, parts: held.parts.filter((p) => !(RECORD_PARTS as readonly string[]).includes(p.name)),
  rows: Object.fromEntries(Object.entries(held.rows).map(([t, rows]) => [t, RECORD_TABLES.has(t) ? [] : rows])),
});

/** Of a refusal that was recorded: the connection is fine, and there is no use in trying again. */
class Refused extends Error {}

/** `refused`: the server refused an act, which is recorded, and nothing else was written. */
interface Published { revision: string; stamp: string; extras: Content; refused?: string; made?: Held }

/**
 * Everything a save does to these tables. A table that is not there yet, and a schema that is not there, give no answer, and
 * are left to the save to report.
 */
const RIGHTS = `select pg_is_in_recovery() or current_setting('default_transaction_read_only') = 'on' as server_reads,
  has_schema_privilege(to_regnamespace($1)::oid, 'usage')
  and (select bool_and(has_table_privilege(to_regclass(t)::oid, 'select') and has_table_privilege(to_regclass(t)::oid, 'insert')
    and has_table_privilege(to_regclass(t)::oid, 'update') and has_table_privilege(to_regclass(t)::oid, 'delete')) from unnest($2::text[]) as t) as edit`;
const WRITTEN = ['projects', 'project_parts', ...TABLE_NAMES, 'integration_records'].map((t) => `${SCHEMA}.${t}`);

async function accessOn(c: Connection, user: string, project: string): Promise<Access> {
  const { server_reads, edit } = (await c.query(RIGHTS, [SCHEMA, WRITTEN])).rows[0] as { server_reads: boolean; edit: boolean | null };
  if (server_reads) return { edit: false, why: 'The database lets this account only read at the moment, for example because the server is a standby copy. Connect to a server that takes changes, or ask whoever runs the database.' };
  const standing = await wholeStanding(c, project);
  const governed = standing && { governed: governedOf(standing) };
  if (standing && !standing.mayEdit) return { edit: false, why: `You can read this project. Editing needs the right to edit. Ask the project manager to give it to the account "${user}".`, ...governed };
  if (edit === false) return { edit: false, why: `You can read this project. Editing needs the right to edit. Ask whoever runs the database to give it to the account "${user}".`, ...governed };
  return { edit: true, ...governed };
}

/** Someone else got in between: start over, and see what they did. */
const OVERTAKEN = new Set<unknown>(['40001', '40P01', '23505']);
const ATTEMPTS = 5;
/** How often a change starts over. In a governed project that is each time somebody else had the lock first, and costs next to nothing. */
const CHANGES = 25;
/** The project turned out to be governed: another transaction, as the protection was tested with that. */
class Governs extends Error {}
const NEVER_READ = 'Nothing was written. This project has integration data made by a newer version of ICD Workbench, which was never read here, so it cannot be written again.';
const NOT_STORABLE = 'holds a character that a PostgreSQL database cannot store (NUL, or half of a two-part character). Remove it and save again.';

/** The screens name an accepted warning by the names of LRUs and buses, and the server keeps it by their IDs. */
function inStoredNames(act: GovernedAct, content: Content): GovernedAct {
  if (act.kind !== 'withdraw' && act.kind !== 'release') return act;
  if (act.kind === 'release') return { ...act, release: decidedInStored(act.release, content) };
  return { ...act, finding: storedFinding(content)(act.finding) };
}
function storedFinding(content: Content): (finding: string) => string {
  const kept = (content.dispositions ?? []) as { finding: string }[];
  const shown = named(opened(content as unknown as StoredProject)).dispositions ?? [];
  return (finding) => kept[shown.findIndex((d) => d.finding === finding)]?.finding ?? finding;
}
function decidedInStored<R extends Pick<Baseline, 'validation'>>(release: R, content: Content): R {
  const { validation } = release;
  if (!validation?.decisions?.length) return release;
  const stored = storedFinding(content);
  return { ...release, validation: { ...validation, decisions: validation.decisions.map((d) => ({ ...d, finding: stored(d.finding) })) } };
}

export class PostgresRepository implements ProjectRepository<StoredProject> {
  private connection?: Connection;
  private watching = false;
  private queue: Promise<unknown> = Promise.resolve();
  /** Revision last loaded or saved here, so that our own writes are not reported as outside changes. */
  private known = '';
  /** The stamp that went with it. */
  private stamp = '';
  /** The rows as last seen, which can be older than `known`: what others wrote since is found out by the next look. */
  private seen?: Seen;
  /** Values not known here, as last seen, for when the project is removed while it is open. */
  private extras: Content = {};
  /** The last attempt was turned away, so do not keep knocking. Cleared by a load or a save, which someone asked for. */
  private refused = false;

  constructor(private readonly name: string, private readonly options: PostgresOptions) {}

  /** One thing at a time, in the order asked for, on one connection. It is kept only while someone watches. */
  private run<T>(work: (c: Connection) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      try {
        if (this.connection?.lost) this.drop();
        const c = (this.connection ??= await this.options.connect());
        const result = await work(c);
        this.refused = false;
        return result;
      } catch (e) {
        this.refused = e instanceof RefusedError;
        // After a refusal by the workbench itself the connection is fine. After anything else, take a new one.
        if (!(e instanceof ConflictError)) this.drop();
        throw e;
      } finally {
        if (!this.watching) this.drop();
      }
    });
    this.queue = next.catch(() => {});
    return next;
  }

  private drop() {
    this.connection?.close();
    this.connection = undefined;
  }

  private async readStamp(c: Connection, tables?: number) {
    return stampWith(await stampsNow(c, this.name, await hasRecords(c, tables)), await standingOf(c, this.name));
  }

  private give({ content, standing }: Pick<Held, 'content' | 'standing'>, revision: string): Stored {
    const unknown = unknownIn(content);
    // As it is, of whatever shape: `checked` looks at it.
    return { project: content as unknown as StoredProject, revision, ...(Object.keys(unknown).length ? { unknown } : {}), ...(standing ? { governed: governedOf(standing) } : {}) };
  }

  private explain(e: unknown, doing: 'read' | 'save'): unknown {
    switch (sqlState(e)) {
      case '42501': return new Error(doing === 'save' ? `Nothing was written. The account "${this.options.user}" may read this project but not change it.` : `The account "${this.options.user}" may not read the ICD Workbench tables. Ask whoever runs the database for access.`);
      // Names are unique among all projects, also those that are governed and hidden from this account.
      case '23505': return (e as { constraint?: string }).constraint !== 'projects_name_key' ? e : new Error(`Nothing was written. There is a project named ${this.name} in this database already, which the account "${this.options.user}" may not see. Choose another name, or ask the project manager for a right in it.`);
      case '55P03': return new Error('Someone else is saving to this project. Try again in a moment.');
      default: return e;
    }
  }

  private look(c: Connection, from?: Seen): Promise<{ seen?: Seen; stamp: string }> {
    return transaction(c, READ, async () => {
      const seen = await see(c, this.name, await needTables(c), '', from);
      return { seen, stamp: seen ? stampWith(seen.known.stamps, seen.standing) : await this.readStamp(c) };
    });
  }

  load(): Promise<Stored | undefined> {
    return this.run(async (c) => {
      const { seen, stamp } = await this.look(c);
      const stored = seen && this.give(seen, revisionSeen(seen));
      this.seen = seen;
      this.known = stored?.revision ?? EMPTY;
      this.stamp = stamp;
      if (stored) this.extras = stored.unknown ?? {};
      return stored;
    }).catch((e) => { throw this.explain(e, 'read'); });
  }

  access(): Promise<Access> {
    return this.run((c) => accessOn(c, this.options.user, this.name)).catch((e) => {
      if (e instanceof UnreachableError) throw e;
      return unknownAccess(e);
    });
  }

  /** Says so before the save that changes the tables, which shuts older versions out. */
  conversion(project?: StoredProject): Promise<string | undefined> {
    if (!project) return Promise.resolve(undefined);
    const [records, needed, names] = [holdsIntegration(tidied(project)), formOfVariables(project), needsOf(project)];
    if (!records && needed === FORMAT && !names.length) return Promise.resolve(undefined);
    return this.run(async (c) => {
      const format = await tablesFormat(c);
      if (format < TABLES_NEEDED) return undefined;
      // Nobody has a project open that is not there yet.
      const row = needed > FORMAT || names.length ? (await c.query(HEAD, [this.name])).rows[0] as { format: number; needs: string | null } | undefined : undefined;
      const stored = row?.format;
      // One that is governed is closed already to the versions that do not know units and paths.
      const governed = stored !== undefined && isGoverned(stored);
      const from = stored === undefined ? Infinity : governed ? Math.max(stored - GOVERNED_FROM, FORMAT_NEWER) : stored;
      const had = row?.needs ? JSON.parse(row.needs) as unknown : [];
      const added = row && Array.isArray(had) ? names.filter((n) => !had.includes(n)) : [];
      if (governed) {
        if (from >= needed && !added.length) return undefined;
        // The save is refused, and says why. To ask first whether older versions may be shut out would be for nothing.
        const rules = (await c.query(`select format from ${GOVERNED}.meta`)).rows[0]?.format as number;
        if (from < needed && needed === FORMAT_DISCRETES && rules < TAKES_DISCRETES || added.some((n) => !takesNeed(rules, n))) return undefined;
      }
      const asked = [...(records && format < TABLES_FORMAT ? [NEW_TABLE] : []), ...(from < needed ? [needed === FORMAT_DISCRETES ? NEW_DISCRETES : NEW_VARIABLES] : []), ...(added.length ? [newNeeds(added)] : [])];
      return asked.length ? asked.join('\n\n') : undefined;
    }).catch((e) => { throw this.explain(e, 'save'); });
  }

  save(project: StoredProject, base: string, unknown?: Record<string, unknown>, _progress?: Progress, made?: (stored: Stored) => void): Promise<string> {
    // Taken now: what the caller does with the project later is not part of this save.
    const own = plain(tidied(project));
    return this.run(async (c) => {
      let upgrade = false;
      for (let attempt = 1; ; attempt++) {
        try {
          // The table is made in the transaction of the save, so that a save that is refused changes nothing.
          const saved = await transaction(c, upgrade ? '' : WRITE, () => this.publish(c, own, base, unknown, upgrade, !!made));
          if (saved.refused !== undefined) throw new Refused(saved.refused);
          this.stamp = saved.stamp;
          this.extras = saved.extras;
          if (saved.made) made!(this.give(saved.made, revisionHeld(saved.made)));
          return (this.known = saved.revision);
        } catch (e) {
          if (e instanceof NoTable) upgrade = true;
          else if (upgrade && sqlState(e) === '42501') throw this.mayNotUpgrade();
          else if (attempt >= ATTEMPTS || !OVERTAKEN.has(sqlState(e))) throw e;
        }
      }
    }).catch((e) => { throw this.explain(e, 'save'); });
  }

  private mayNotUpgrade() {
    return new Error(`Nothing was written. Software endpoints, signal bindings and configurations need a new table in the database, and the account "${this.options.user}" may not make it. Ask whoever has the account that created the tables to run "ICD Workbench: Connect to Database" and choose Update the tables.`);
  }

  change(work: Work<StoredProject>, options: ChangeOptions<StoredProject>): Promise<Changed<StoredProject>> {
    // A first save has nothing to go on top of.
    if (options.base === EMPTY) return changeByWhole(this, work, options);
    return this.run(async (c) => {
      let [upgrade, governed] = [false, !!this.seen?.standing];
      for (let attempt = 1; ; attempt++) {
        try {
          const done = await transaction(c, governed && !upgrade ? WRITE : WRITE_ON, () => this.putOn(c, work, options.base, governed, upgrade));
          if (done.refused !== undefined) throw new Refused(done.refused);
          // After the lock is let go, as nobody waits for it.
          const { now, over, made } = done;
          const stored = this.give(now, revisionSeen(now));
          this.seen = now;
          this.stamp = stampWith(now.known.stamps, now.standing);
          this.extras = stored.unknown ?? {};
          this.known = stored.revision;
          return { stored, over, made };
        } catch (e) {
          if (e instanceof NoTable && !upgrade) upgrade = true;
          else if (!governed && (e instanceof Governs || e instanceof NoRight)) governed = true;
          else if (upgrade && sqlState(e) === '42501') throw this.mayNotUpgrade();
          else if (!(e instanceof Overtaken) && !OVERTAKEN.has(sqlState(e))) throw e;
          else if (attempt >= CHANGES) { const { seen } = await this.look(c); throw new ConflictError(seen && this.give(seen, revisionSeen(seen))); }
        }
      }
    }).catch((e) => { throw this.explain(e, 'save'); });
  }

  /** One attempt, with the project locked. */
  private async putOn(c: Connection, work: Work<StoredProject>, base: string, governed: boolean, upgrade: boolean): Promise<{ refused: string } | { refused?: undefined; now: Seen; over: boolean; made: boolean }> {
    const tables = await needTables(c);
    const seen = await see(c, this.name, tables, 'for update', this.seen);
    if (!seen) throw new ConflictError(undefined);
    if (seen.standing && !governed) throw new Governs();
    // After the project is locked, as in `publish`.
    if (upgrade) await addSteps(c);
    const revision = revisionSeen(seen);
    const over = revision !== base;
    let given: Content;
    try {
      given = work(this.give(seen, revision), !over) as unknown as Content;
    } catch (e) {
      // SQL by hand can come between the stamps and the rows, and then this was asked about something that was never stored.
      if (over && !seen.standing && !sameStamps(seen.known.stamps, await stampsNow(c, this.name, await hasRecords(c, tables)))) throw new Overtaken();
      throw e;
    }
    const { known } = seen;
    let target = withListsOf(seen.content, { ...unknownIn(seen.content), ...tidied(given as unknown as StoredProject) as unknown as Content });
    // As in `publish`: what is stored in a newer format is not part of what was read, and is not written.
    if (known.newer !== undefined) target = { ...apartMarks(target).content, integrationNewer: known.newer };
    if (known.newer !== undefined ? holdsIntegration(target) : target.integrationNewer !== undefined) throw new Error(NEVER_READ);
    if (holdsIntegration(target) && !(await hasRecords(c, tables))) throw new NoTable();
    if (seen.standing) return this.putOnGoverned(c, seen, seen.standing, target, over, tables);

    const needs = needsOf(target, seen.needs);
    const format = Math.max(seen.format, formNeeded(target, needs));
    const design = withNeeds(withMarks(target, seen.marks), format, needs);
    const edits = editsFor(known, design);
    if (!edits.length) return { now: seen, over, made: false };
    await this.writeRows(c, seen.id, edits);
    const { xmin } = (await c.query(`update ${SCHEMA}.projects set format = $2, saved_at = now(), saved_by = current_user where id = $1 returning xmin::text as xmin`, [seen.id, format])).rows[0] as { xmin: string };
    const head = { id: seen.id, format, xmin: Number(xmin), server: seen.server };
    const now = seenAs(head, knownAfter(known, edits, design, head.xmin), seen);
    // Whoever writes past the lock, as SQL by hand does, may have written since the rows were read.
    if (!sameStamps(now.known.stamps, await stampsNow(c, this.name, await hasRecords(c, tables)))) throw new Overtaken();
    return { now, over, made: false };
  }

  private async putOnGoverned(c: Connection, seen: Seen, standing: Standing, target: Content, over: boolean, tables: number): Promise<{ refused: string } | { refused?: undefined; now: Seen; over: boolean; made: boolean }> {
    let edits: TableEdit[] = [];
    const form = raised(seen, target);
    const done = await this.withServer(c, seen, standing, target, {
      differs: (edit) => { edits = editsFor(seen.known, withNeeds(withMarks(workingCopy(edit), seen.marks), form.format, form.needs), KEPT_BY_SERVER); return edits.length > 0; },
      write: () => this.writeRows(c, seen.id, edits),
    });
    if (done.refused !== undefined) return done;
    if (!edits.length && !done.acted) return { now: seen, over, made: false };
    const now = (await see(c, this.name, tables, '', seen))!;
    return { now, over, made: !same(now.content, target) };
  }

  private async writeRows(c: Connection, id: string, edits: TableEdit[]): Promise<void> {
    const bad = unstorableIn(edits);
    if (bad) throw new Error(`Nothing was written. ${bad} ${NOT_STORABLE}`);
    await writeEdits(c, id, edits);
  }

  private async publish(c: Connection, own: Content, base: string, unknown: Content | undefined, upgrade: boolean, tells: boolean): Promise<Published> {
    const tables = await needTables(c);
    // Locks the project, so that of two saves at once the second waits, and then finds itself overtaken.
    const held = await read(c, this.name, tables, 'for update');
    // After the project is locked: the new table locks out writers of every project, and one that had this row would wait for it in a circle.
    if (upgrade) await addSteps(c);
    const extras = unknown ?? (held ? unknownIn(held.content) : this.extras);
    let target: Content = { ...plain(extras), ...own };
    // What is stored in a newer format is not part of what was read, and is not written.
    if (held?.newer !== undefined) target = { ...apartMarks(target).content, integrationNewer: held.newer };
    const revision = held?.standing ? revisionGoverned(target, held.standing) : revisionOf(target);
    const current = held ? revisionHeld(held) : EMPTY;
    if (revision !== current) {
      if (current !== base) throw new ConflictError(held && this.give(held, current));
      if (held?.newer !== undefined ? holdsIntegration(target) : target.integrationNewer !== undefined) throw new Error(NEVER_READ);
      if (holdsIntegration(target) && !(await hasRecords(c, tables))) throw new NoTable();
      if (held?.standing) return this.publishGoverned(c, held, held.standing, target, revision, tells, tables);
      // It never goes back: what was stored with a unit or a path may still be asked for.
      const needs = needsOf(target, held?.needs);
      const format = Math.max(held?.format ?? FORMAT, formNeeded(target, needs));
      const id = held?.id ?? ((await c.query(`insert into ${SCHEMA}.projects (name, format) values ($1, $2) returning id`, [this.name, format])).rows[0].id as string);
      await write(c, id, held ?? { parts: [], rows: {}, records: [], marks: {} }, target, { format, needs });
      await c.query(`update ${SCHEMA}.projects set format = $2, saved_at = now(), saved_by = current_user where id = $1`, [id, format]);
    }
    return { revision, stamp: await this.readStamp(c, tables), extras: unknownIn(target) };
  }

  private async publishGoverned(c: Connection, held: Held, standing: Standing, target: Content, revision: string, tells: boolean, tables: number): Promise<Published> {
    const form = raised(held, target);
    const done = await this.withServer(c, held, standing, target, { differs: (edit) => form.needs !== held.needs || editsIn(held.content, edit), write: (edit) => write(c, held.id, withoutRecords(held), workingCopy(edit), form) });
    if (done.refused !== undefined) return { revision: '', stamp: '', extras: {}, refused: done.refused };
    const now = (await read(c, this.name, tables))!;
    // The server puts in its own time, and the account for the name. Then what is stored is not what was handed in. Whoever does not
    // want to be told goes on with a revision that is not stored, so that the next look brings it.
    const alike = revisionOf(now.content) === revisionOf(target);
    const known = alike || tells;
    return { revision: known ? revisionHeld(now) : revision, stamp: known ? await this.readStamp(c, tables) : '', extras: unknownIn(target), ...(tells && !alike ? { made: now } : {}) };
  }

  /**
   * A save of a governed project: the edits go into the working copy, and what was done is asked of the server. All of it, or none.
   * `by` finds out whether the edits hold anything for the working copy, and writes them.
   */
  private async withServer(c: Connection, held: Pick<Held, 'id' | 'format' | 'needs' | 'content'>, standing: Standing, target: Content, by: { differs(edit: Content): boolean; write(edit: Content): Promise<void> }): Promise<{ refused: string } | { refused?: undefined; acted: boolean }> {
    // Form 1 of the server's rules would refuse the whole save, in words that say nothing.
    const lists = (target as { symbolLists?: { id: string; file?: string }[] }).symbolLists ?? [];
    if (lists.length && standing.format < TAKES_LISTS) throw new Error(oldRules('lists of names', 'remove the list of names under the endpoint again'));
    const large = lists.find((x) => JSON.stringify(x).length > LIMITS.list);
    if (large) throw new Error(`Nothing was written. The list of names from ${large.file} is longer than a governed project takes: ${said(LIMITS.list)} characters as it is stored. Take a list with fewer names. Your edits are still in the workbench.`);
    const told = tell(held.content, target);
    // Before the names of what is new in it: a release policy is refused as the rule that it is.
    if (told.refused !== undefined) throw new Error(`Nothing was written. ${told.refused}`);
    // Each name has a form of the protection from which on the server knows it. See protection/needs.ts.
    const more = needsOf(target, held.needs).filter((n) => !held.needs.includes(n) && !takesNeed(standing.format, n));
    if (more.length) throw new Error(oldRules(more.map((n) => needWords(n).what).join(' and '), 'take it out again'));
    const { edit } = told;
    const acts = told.acts.map((a) => (a.kind === 'release' ? { ...a, release: decidedInStored(a.release, target) } : a));
    const edits = by.differs(edit);
    if (edits && !standing.mayEdit) throw new Error(`Nothing was written. This project is governed, and the account "${this.options.user}" has no right to edit it. Your edits are still in the workbench.`);
    const bad = unstorable(acts.map((a): Part => ({ name: a.kind === 'commit' ? `The commit ${a.record.rev}` : a.kind === 'decide' ? 'The accepted warning' : a.kind === 'release' ? 'The release' : 'The approval', kind: 'value', value: JSON.stringify(a) })), {});
    if (bad) throw new Error(`Nothing was written. ${bad} ${NOT_STORABLE}`);
    for (const a of acts) { const long = tooLong(a, held.content.committed); if (long) throw new Error(`Nothing was written. ${long}`); }
    if (standing.format < TAKES_DISCRETES && formOfVariables(target) === FORMAT_DISCRETES) throw new Error(oldRules('flight software variables of discretes', 'take the names of discretes for Flight software and Simulation out again'));
    const deep = edits && Object.entries(workingCopy(edit)).find(([, v]) => tooDeep(v))?.[0];
    if (deep) throw new Error(`Nothing was written. ${deepText(`Something in "${deep}"`)} Your edits are still in the workbench.`);
    await c.query('savepoint before');
    try {
      // Before the acts: whoever wrote the edits of a commit is an author of it, and not of the next one.
      if (edits) {
        await by.write(edit);
        await c.query(`update ${SCHEMA}.projects set format = $2 where id = $1`, [held.id, GOVERNED_FROM + raised(held, target).format]);
      }
      await perform(c, standing, acts);
    } catch (e) {
      if (!(e instanceof ActRefused)) throw e;
      await c.query('rollback to savepoint before');
      const left = edits ? ' Your edits are still in the workbench, and not stored.' : '';
      if (e.index > 0) throw new Error(`${e.message}${left}`);
      // The server recorded the attempt, and that went with the edits. Asked again without them, it gives the same answer, and that is kept.
      return { refused: await perform(c, standing, acts.slice(0, 1)).then(() => { throw new Error('Nothing was written. The server gave two answers. Try again.'); }, (again) => { if (again instanceof ActRefused) return `${again.message}${left}`; throw again; }) };
    }
    return { acted: acts.length > 0 };
  }

  /** Reads the project as governed, or says that it is none. */
  private async readGoverned(c: Connection): Promise<Held & { standing: Standing; tables: number }> {
    const tables = await needTables(c);
    const held = await read(c, this.name, tables);
    if (!held?.standing) throw new Error('This project is not governed, or it is not there any more.');
    return { ...held, standing: held.standing, tables };
  }

  act(act: GovernedAct, base: string): Promise<Stored | undefined> {
    return this.run(async (c) => {
      for (let attempt = 1; ; attempt++) {
        try {
          const done = await transaction(c, WRITE, async () => {
            const held = await this.readGoverned(c);
            const seen = revisionHeld(held) === base;
            // These are about what was on screen. The others name what they are about.
            if (!seen && ['approve', 'release', 'withdraw'].includes(act.kind)) throw new ConflictError(this.give(held, revisionHeld(held)));
            // The refusal is recorded in this transaction, so it is an answer and no error until that is over.
            const refused = await carryOut(c, held.standing, inStoredNames(act, held.content), held.content.committed as InstanceDesign).then(() => undefined, (e) => { if (e instanceof ActRefused) return e.message; throw e; });
            if (refused !== undefined) return { refused };
            const now = await read(c, this.name, held.tables);
            // Without the right that was taken from oneself the project is out of sight.
            return { now: seen ? now : undefined, stamp: seen && now ? await this.readStamp(c, held.tables) : '' };
          });
          if (done.refused !== undefined) throw new Refused(done.refused);
          if (!done.now) return undefined;
          const stored = this.give(done.now, revisionHeld(done.now));
          this.stamp = done.stamp;
          this.known = stored.revision;
          return stored;
        } catch (e) {
          if (attempt >= ATTEMPTS || !OVERTAKEN.has(sqlState(e))) throw e;
        }
      }
    }).catch((e) => { throw this.explain(e, 'save'); });
  }

  ask(question: Question): Promise<Answer> {
    // The export of a release goes on without it, so why there is none is an answer too.
    if (question.about === 'mark') return this.run((c) => readMark(c, this.name, question.release)).catch(noMark).then((answer) => ({ about: 'mark', answer }));
    return this.run((c) => transaction(c, READ, async () => {
      const standing = await standingOf(c, this.name);
      if (!standing) throw new Error('This project is not governed, or it is not there any more.');
      return answerTo(c, standing, question, this.name);
    })).catch((e) => { throw this.explain(e, 'read'); });
  }

  watch(onChange: (stored: Stored) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void, onAccess?: (access: Access) => void): { dispose(): void } {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    /** Said once, not every few seconds while the database is away. */
    let said = '';
    const check = () => this.run(async (c) => {
      if (stopped) return undefined;
      // First, so that it is told also when the tables can no longer be read.
      if (onAccess) onAccess(await accessOn(c, this.options.user, this.name).catch((e) => { if (e instanceof UnreachableError) throw e; return unknownAccess(e); }));
      if ((await this.readStamp(c)) === this.stamp) return undefined;
      const { seen, stamp } = await this.look(c, this.seen);
      this.stamp = stamp;
      this.seen = seen;
      if (!seen) {
        if (this.known === EMPTY) return undefined;
        this.known = EMPTY;
        throw new Error('The project is gone from the database, or this account may no longer see it. What is on screen has been kept.');
      }
      const stored = this.give(seen, revisionSeen(seen));
      if (stored.revision === this.known) return undefined;
      this.known = stored.revision;
      this.extras = stored.unknown ?? {};
      return stored;
    });
    const again = () => { if (!stopped) timer = setTimeout(() => void look(), this.options.pollMs ?? 5000); };
    const look = async () => {
      try {
        const stored = this.refused ? undefined : await check();
        if (!this.refused) said = '';
        if (stored && !stopped) onChange(stored);
        // Only a stamp was compared, which says nothing about whether the content can be used.
        else if (!this.refused && !stopped) onFine?.(false);
      } catch (e) {
        const error = this.explain(e, 'read') as Error;
        if (!stopped && sqlState(e) === '42501') onAccess?.({ edit: false, why: error.message });
        if (!stopped && error.message !== said) onError(error);
        said = error.message;
      }
      again();
    };
    this.watching = true;
    again();
    return {
      dispose: () => {
        stopped = true;
        this.watching = false;
        clearTimeout(timer);
        // After what is still under way.
        void this.queue.then(() => { if (!this.watching) this.drop(); });
      },
    };
  }
}
