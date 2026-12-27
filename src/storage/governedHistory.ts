import type { AuditSaid, MarkedRelease } from '../core/model/governed';
import { PROTECTION_FORMAT } from './postgresProtection';
import type { Connection } from './connection';

/**
 * The audit history of a governed project, as far as the account may read it. It only reads, in one read only transaction, what
 * the protection lets every reader of the project select. See "Export the audit history" in docs/database.md.
 */

/** `beforeSeal`: the sum of what an accepted warning was before the event, null for other events. */
export interface StoredEvent { number: number; data: string; previous: string; sum: string; beforeSeal: string | null }
/** A record that the project held when it was governed, as it is now. */
export interface StoredRecord { t: string; record: string; copy: number; name: string | null; time: string | null; revision: string | null; checksum: string | null; reason: string | null; role: string | null; label: string | null; id: string | null; seal: string }
export interface StoredRefusal { number: number; time: string; account: string; accountId: number; signedIn: string | null; action: string; reason: string }
export interface StoredHistory {
  project: number;
  /** All of them, oldest first. */
  events: StoredEvent[];
  records: StoredRecord[];
  refused: StoredRefusal[];
  /** What the server says is not as it was recorded. Only asked for with `known`. */
  altered: string[];
}

/** No right to read it, or no governed project of this name. The server answers the two alike. */
export class NoHistory extends Error {
  constructor(message = 'There is no such project for this account, or it is not governed. The audit history is for the accounts that have a right in the project.') { super(message); }
}

const seal = `encode(sha256(convert_to(data::text, 'UTF8')), 'hex')`;
const RECORDS = ['history', 'baselines', 'approval_records', 'dispositions'].map((t) => `select '${t}' as t, record, copy,
  coalesce(data ->> 'author', data ->> 'actor', data ->> 'name', data ->> 'reviewer') as name, data ->> 'date' as time, coalesce(data ->> 'rev', data ->> 'revision') as revision,
  coalesce(data ->> 'design', data ->> 'checksum') as checksum, coalesce(data ->> 'message', data ->> 'reason') as reason, data ->> 'role' as role, data ->> 'label' as label, data ->> 'id' as id, ${seal} as seal
  from icd_workbench.${t} where project_id = $1`).join(' union all ');

/** The number of a governed project that this account may read. */
async function projectOf(c: Connection, name: string): Promise<number> {
  const there = (await c.query(`select to_regclass('icd_governed.meta') is not null as there`)).rows[0].there;
  const standing = there ? (await c.query('select icd_governed.standing($1) as s', [name])).rows[0].s as { project: number; format: number } | null : null;
  if (!standing) throw new NoHistory();
  if (standing.format > PROTECTION_FORMAT) throw new NoHistory(`This project is governed by rules in form ${standing.format}, made by a newer version of ICD Workbench. This version knows forms up to ${PROTECTION_FORMAT}. Update ICD Workbench, or its command line tool.`);
  return standing.project;
}

/** One state of the database for all that is read, and nothing can be written. */
async function reading<T>(c: Connection, work: () => Promise<T>): Promise<T> {
  await c.query('begin transaction isolation level repeatable read read only');
  try { return await work(); } finally { await c.query('rollback').catch(() => {}); }
}

/** `known`: the number and the sum of an event that was exported before, or null for none. With it the server also looks at all its records. */
export const readHistory = (c: Connection, name: string, known?: { number: number; sum: string } | null): Promise<StoredHistory> =>
  reading(c, async () => historyOf(c, await projectOf(c, name), known));

/** The same within a transaction of the caller, which has to hold one state of the database. */
export async function historyOf(c: Connection, project: number, known?: { number: number; sum: string } | null): Promise<StoredHistory> {
  const of = async <T>(sql: string, ...more: unknown[]) => (await c.query(sql, [project, ...more])).rows as unknown as T[];
  return {
    project,
    events: await of<StoredEvent>(`select number::float8 as number, data::text as data, previous, sum,
      case when action = 'decide' then encode(sha256(convert_to((data -> 'before')::text, 'UTF8')), 'hex') end as "beforeSeal" from icd_governed.events where project_id = $1 order by number`),
    records: await of<StoredRecord>(RECORDS),
    refused: await of<StoredRefusal>('select number::float8 as number, at as time, login as account, login_id::float8 as "accountId", signed_in as "signedIn", tried as action, why as reason from icd_governed.refused where project_id = $1 order by number'),
    altered: known === undefined ? [] : (await of<{ x: string }>('select icd_governed.verify($1, $2, $3) as x', known?.number ?? null, known?.sum ?? null)).map((r) => r.x),
  };
}

const RELEASED = `from icd_governed.events e where e.project_id = $1 and e.data ->> 'action' = 'release'`;
/** The releases that the server made, by label, each with the event of its second check or null. In the transaction of the caller. */
export const releasedOf = async (c: Connection, project: number): Promise<Record<string, number | null>> =>
  Object.fromEntries((await c.query(`select e.data ->> 'label' as label, (e.data ->> 'check')::float8 as "check" ${RELEASED} order by e.number`, [project])).rows.map((r) => [r.label as string, r.check as number | null]));

/** The last event as it is now, for the manifest of a release (issue 182). */
export const readMark = (c: Connection, name: string, release: MarkedRelease): Promise<AuditSaid> => reading(c, async () => {
  const project = await projectOf(c, name);
  const [found] = (await c.query(`select e.number::float8 as number, e.sum, to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as read,
      exists (select from icd_workbench.baselines b where b.project_id = $1 and b.data ->> 'label' = $2 and b.data ->> 'checksum' = $3) as held
    from icd_governed.events e where e.project_id = $1 order by e.number desc limit 1`, [project, release.label, release.checksum ?? null])).rows as { number: number; sum: string; read: string; held: boolean }[];
  if (!found) return { missing: 'The audit history in the database holds no event.' };
  if (!found.held) return { missing: 'The governed project in the database does not hold this release.' };
  const [made] = (await c.query(`select (e.data ->> 'check')::float8 as "check" ${RELEASED} and e.data ->> 'label' = $2 and e.data ->> 'checksum' = $3`, [project, release.label, release.checksum ?? null])).rows as { check: number | null }[];
  return { project: name, number: found.number, sum: found.sum, read: found.read, release: made ? { check: made.check } : null };
});
