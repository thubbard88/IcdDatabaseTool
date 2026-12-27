import type { Baseline, Disposition } from '../core/model/types';
import type { InstanceDesign } from '../core/instances/types';
import type { Evaluation } from '../core/releaseEvaluation';
import { instanceShapeProblems } from '../core/stored/validate';
import type { Connection } from '../storage/connection';
import { NEEDS_FROM, readNeeds } from '../storage/newerForms';

/**
 * All that the checker asks of the database: which projects there are to check, one reading of a project, and the one thing it writes,
 * its report. See section 4 of docs/design/release-policy.md. The server decides whether it takes the report.
 */

/** The form of the protection with the second check, and the newest that is known here. */
export const CHECKS_FROM = 4;
export const KNOWN_FORM = 4;
/** Added to the format of a project when it is governed. */
const GOVERNED_FROM = 1000;

/** It cannot be checked, for a reason to act on. */
export class NotChecked extends Error {}

/** Which file this is: what the checker says of itself. */
export interface Checker { version: string; sha256: string }

/** What a project is judged by, all of it from one moment. */
export interface Reading {
  project: number;
  /** The numbers that the report is bound to. */
  commit: number;
  policyNumber: number;
  decisions: number;
  revision: string;
  design: InstanceDesign;
  dispositions: Disposition[];
  /** The newest release, as it is stored. */
  last?: Baseline;
  /** Names of LRUs and buses from before they had IDs, which an old release still uses. */
  oldNames?: Record<string, Record<string, string>>;
  /** As stored, whatever it holds. Undefined in a project without a policy. */
  policy: unknown;
  approvals: string[];
  selfApproval: boolean;
}

/** One view of the data for all of the work, in which the server lets nothing be written. */
async function oneView<T>(c: Connection, work: () => Promise<T>): Promise<T> {
  await c.query("begin isolation level repeatable read read only; set local search_path = pg_catalog, pg_temp; set local lock_timeout = '10s'; set local idle_in_transaction_session_timeout = '60s'");
  try {
    return await work();
  } finally {
    // Nothing was written, so there is nothing to keep.
    await c.query('rollback').catch(() => c.close());
  }
}

/** Whether the database has the protection, in a form that is known here. */
async function needForm(c: Connection): Promise<void> {
  const there = (await c.query("select to_regclass('icd_governed.meta') is not null as there")).rows[0].there;
  if (!there) throw new NotChecked('This database has no governed projects, so there is nothing to check.');
  const form = Number((await c.query('select format from icd_governed.meta')).rows[0]?.format);
  if (form < CHECKS_FROM) throw new NotChecked(`The protection of governed projects in this database is of form ${form}, which has no second check yet. The administrator of the database brings it up to date, with the script of "icd-workbench govern update".`);
  if (form > KNOWN_FORM) throw new NotChecked(`The protection of governed projects in this database is of form ${form}, made by a newer version. This checker knows forms up to ${KNOWN_FORM}. Use a newer one.`);
}

/** A project that asks for a second check. `evidence` is the number of the check that counts for it as it is now, if there is one. */
export interface Due { name: string; revision: string; evidence: number | null }

/** The projects that this account is to check. The server notes the time of the question, so that people see when the checker was here last. */
export async function toCheck(c: Connection): Promise<Due[]> {
  await needForm(c);
  const said = (await c.query('select icd_governed.to_check() as answer')).rows[0].answer as { ok: true; projects: Due[] } | { ok: false; why: string };
  if (!said.ok) throw new NotChecked(`The server said: ${said.why} The administrator of the database names an account as a checker.`);
  return said.projects;
}

/** What is used of the answer of `icd_governed.standing`. The policy is the one that the server goes by, and not the copy for the screens. */
interface Standing {
  project: number; commit: number; policy: number; decisions: number; required: string[]; selfApproval: boolean; releasePolicy: unknown;
  /** `says`: why the second check does not let the project be released. */
  recheck: { says: string | null } | null;
}
const standingOf = async (c: Connection, name: string) => (await c.query('select icd_governed.standing($1) as standing', [name])).rows[0].standing as Standing | null;

/** What still stands in the way after the check that counts, in the words of the server. Null where it passed. */
export const stillSays = async (c: Connection, name: string): Promise<string | null> => (await standingOf(c, name))?.recheck?.says ?? null;

const wellFormed = (what: string, key: string, value: unknown): void => {
  const [bad] = instanceShapeProblems(key, value);
  if (bad) throw new NotChecked(`${what} cannot be read${bad.path ? ` at ${bad.path}` : ''}: expected ${bad.expected}, found ${bad.actual}.`);
};

/** Refuses data of another shape than this version knows. Apart from the reading, as the work on what a project holds has a limit of time. */
export function needShape({ design, dispositions, last }: Reading): void {
  wellFormed('The committed design', 'committed', design);
  wellFormed('The list of accepted warnings', 'dispositions', dispositions);
  if (last) wellFormed('The last release', 'baselines', [last]);
}

/** What the server is asked for is given up after a while, so that a project that somebody else holds does not keep the others waiting. The driver itself gives up the whole connection after 60 seconds. */
export const WAITS = "set statement_timeout = '50s'; set lock_timeout = '10s'";

export function read(c: Connection, name: string): Promise<Reading> {
  return oneView(c, async () => {
    const s = await standingOf(c, name);
    if (!s) throw new NotChecked('There is no such project for this account, or it is not governed. The project manager gives the account the right to check.');
    const all = async (sql: string) => (await c.query(sql, [s.project])).rows;
    const format = Number((await all('select format from icd_workbench.projects where id = $1'))[0].format) - GOVERNED_FROM;
    if (format > NEEDS_FROM) throw new NotChecked(`The project is in format ${format}, made by a newer version of ICD Workbench. This checker knows formats up to ${NEEDS_FROM}. Use a newer one.`);
    const parts = new Map((await all("select name, value from icd_workbench.project_parts where project_id = $1 and name in ('committed', 'needs', 'oldNames')")).map((r) => [r.name as string, r.value]));
    // First, as what is not known here could not be read, or would be read wrongly.
    readNeeds(parts.get('needs') ?? undefined, format, 'The part "needs" of the project');
    const design = parts.get('committed') as InstanceDesign;
    const dispositions = (await all('select data from icd_workbench.dispositions where project_id = $1 order by position, record, copy')).map((r) => r.data as Disposition);
    const last = (await all('select data from icd_workbench.baselines where project_id = $1 order by position, record collate "C", copy limit 1'))[0]?.data as Baseline | undefined;
    const newest = (await all("select data ->> 'rev' as rev from icd_workbench.history where project_id = $1 order by position, record, copy limit 1"))[0];
    return {
      project: s.project, commit: s.commit, policyNumber: s.policy, decisions: s.decisions, revision: (newest?.rev as string | undefined) ?? 'r0', design, dispositions, last,
      oldNames: (parts.get('oldNames') ?? undefined) as Reading['oldNames'], policy: s.releasePolicy ?? undefined, approvals: s.required, selfApproval: s.selfApproval,
    };
  });
}

/** What the server says to a report. `why` where it refuses it. */
export type Answer = { ok: true; event: number } | { ok: false; why: string };

/** The one thing that is written. */
export async function record(c: Connection, r: Reading, checksum: string, checker: Checker, report: Evaluation): Promise<Answer> {
  return (await c.query('select icd_governed.record_check($1, $2, $3, $4, $5, $6, $7) as answer', [r.project, r.commit, checksum, r.policyNumber, r.decisions, JSON.stringify(checker), JSON.stringify(report)])).rows[0].answer as Answer;
}
