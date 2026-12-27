import { POLICY_WAITS } from '../core/governed';
import { same } from '../core/diff';
import type { Answer, CheckReport, Governed, GovernedAct, GovernedEvent, HeldRight, Question, Refusal, Right, SecondCheck } from '../core/model/governed';
import { checksum } from '../core/sha256';
import type { InstanceDesign } from '../core/instances/types';
import type { ApprovalRecord, Baseline } from '../core/model/types';
import { deepText, tooDeep, withStates, workingCopy, type Act } from '../core/stored/acts';
import { auditJson, auditOf } from '../core/auditExport';
import { historyOf } from './governedHistory';
import { GOVERNED, GOVERNED_FROM, PROTECTION_FORMAT, TAKES_LISTS, TAKES_POLICY } from './postgresProtection';
import type { Connection } from './connection';
import type { Content } from '../core/stored/storedProject';
import { sumsBefore } from '../core/stored/records';

/**
 * A governed project as the connector works with it: how it stands for this
 * account, what is read as its approvals, and each act as a call of the
 * function on the server. See docs/design/governed-projects.md.
 */

/** An approval as the server holds it: `counts` while everything is as it was when it was given. */
interface Given extends ApprovalRecord { event: number; counts: boolean }
/** What `icd_governed.standing` gives. */
export interface Standing {
  format: number;
  project: number;
  events: number;
  commit: number;
  policy: number;
  decisions: number;
  mayEdit: boolean;
  account: string;
  required: string[];
  selfApproval: boolean;
  /** From form 4 on: the label of the newest commit, by which the server knows the committed design. */
  revision?: string;
  /** These three from form 4 on, and null without a release policy. `policySum` is the checksum of the effective one. */
  releasePolicy?: unknown;
  policySum?: string | null;
  /** Null as well where the policy asks for no second check. */
  recheck?: SecondCheck | null;
  /** The rights of this account that count. */
  rights: Right[];
  /** How many releases were made since the project is governed. */
  releases: number;
  approvals: Given[];
  /** From before it was governed. */
  earlier: ApprovalRecord[];
}

/** The server did not do what was asked. `why` is its answer. */
export class ActRefused extends Error {
  constructor(readonly index: number, readonly why: string) { super(`Nothing was written. ${why}`); }
}

export const isGoverned = (format: number) => format >= GOVERNED_FROM;

/** How a governed project stands for this account. Undefined for another project, and in a database without the protection. */
export async function standingOf(c: Connection, name: string): Promise<Standing | undefined> {
  if (!(await c.query('select to_regclass($1) is not null as there', [`${GOVERNED}.meta`])).rows[0].there) return undefined;
  const standing = (await c.query(`select ${GOVERNED}.standing($1) as standing`, [name])).rows[0].standing as Standing | null;
  if (!standing) return undefined;
  if (standing.format > PROTECTION_FORMAT) throw new Error(`This project is governed by rules in form ${standing.format}, made by a newer version of ICD Workbench. This version knows forms up to ${PROTECTION_FORMAT}, so it leaves the project alone. Update the extension to open it.`);
  return standing;
}

/** A project that is governed, for an account that sees its rows and has no right in it: an administrator of the database. */
export const NO_RIGHT = 'This project is governed, and this account has no right in it. An administrator of the database uses a second account for work in a project.';

/**
 * The project as it is read. The state of a release is worked out. An approval of the design as it is now is shown only
 * while it counts, as the workbench would take any other to count: neither one from before the project was governed, nor
 * one that other rules or another accepted warning ended. The events hold all of them. One that counts names the release
 * policy, as in any project, so that it counts here as long as it does on the server.
 */
export function asGoverned(content: Content, standing: Standing): Content {
  const now = sumsOf(content.committed as InstanceDesign);
  const seen = new Set<string>();
  const earlier = (content.approvalRecords ?? []) as ApprovalRecord[];
  const policy = standing.policySum ? { policy: standing.policySum } : {};
  const approvalRecords = [...standing.approvals.filter((a) => a.counts || !now.has(a.checksum)), ...earlier.filter((a) => !now.has(a.checksum))]
    // The newest for a role and content.
    .filter((a) => { const key = `${a.role}|${a.checksum}`; return !seen.has(key) && seen.add(key); })
    .map(({ role, name, date, revision, checksum: sum, counts }: ApprovalRecord & { counts?: boolean }) => ({ role, name, date, revision, checksum: sum, ...(counts ? policy : {}) }));
  return { ...withPolicy(content, standing.releasePolicy ?? undefined), baselines: statesOf((content.baselines ?? []) as Baseline[]), approvalRecords };
}
/**
 * The release policy by which the server judges, and not what the part of that name says. Before form 4 there is none, whatever
 * somebody wrote there. The part itself where the two say the same, which saves working out what comes after it once more.
 */
function withPolicy(content: Content, policy: unknown): Content {
  if (same(content.releasePolicy, policy)) return content;
  const { releasePolicy: _copy, ...rest } = content;
  return policy === undefined ? rest : { ...rest, releasePolicy: policy };
}
/** Of the very same object once: a save looks at the project before and after, and most leave these as they are. */
const once = <T extends object, R>(work: (x: T) => R) => { const known = new WeakMap<T, R>(); return (x: T): R => { if (!known.has(x)) known.set(x, work(x)); return known.get(x)!; }; };
const sumsOf = once((committed: InstanceDesign): ReadonlySet<string> => new Set([checksum(committed), ...sumsBefore(committed)]));
const statesOf = once((baselines: Baseline[]) => withStates(baselines));

/** What the screens are told of it. */
export const governedOf = (s: Standing): Governed => ({
  ...(s.format < TAKES_LISTS ? { oldRules: true as const } : {}), ...(s.format < PROTECTION_FORMAT ? { updateDue: true as const } : {}),
  ...(s.format < TAKES_POLICY ? { noPolicy: true as const } : {}), ...(s.recheck ? { check: s.recheck } : {}),
  account: s.account, rights: s.rights, rules: { number: s.policy, required: s.required, selfApproval: s.selfApproval }, commits: s.commit - 1, releases: s.releases,
  approvals: [...s.approvals.map((a) => ({ ...a, verified: true })), ...s.earlier.map(({ role, name, date, revision, checksum: sum }) => ({ role, name, date, revision, checksum: sum, verified: false, counts: false }))],
});

/** What stands for the content beside the content: with it, whoever saved on other rules, decisions or commits finds that out. */
export const numbersOf = (s: Standing) => [s.commit, s.policy, s.decisions];

/** Whether the edits hold anything for the working copy. */
export const editsIn = (stored: Content, edit: Content): boolean => JSON.stringify(sorted(workingCopy(stored))) !== JSON.stringify(sorted(workingCopy(edit)));
const sorted = (c: Content) => Object.entries(c).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));

/** Calls one of the functions that people use. `index` is that of the act among those of a save. */
async function call(c: Connection, index: number, f: string, ...values: unknown[]): Promise<void> {
  const { ok, why } = (await c.query(`select ${GOVERNED}.${f}(${values.map((_, i) => `$${i + 1}`).join(', ')}) as answer`, values)).rows[0].answer as { ok: boolean; why?: string };
  if (!ok) throw new ActRefused(index, why ?? 'The server refused it.');
}

/** What `icd_governed.set_right` says of an account that is not there, cannot sign in or is above the rules. */
const NO_RIGHTS_HERE = 'This account cannot have rights here.';
const CHECK_ACCOUNT = 'Check that it is spelled exactly as it signs in, capitals included, and that the administrator of the database gave it icd_members, to edit, or icd_readers. An administrator of the database needs a second account, and so does whoever can act as one by way of a role.';

/**
 * What the workbench found by the release policy, which such a release is held to. The server takes the report of the checker
 * in its place where the policy asks for one. Before form 4 it knows of neither. The design goes by the label that the server
 * has for it: after two Git branches were merged the workbench names both, until the next commit.
 */
const evidenceOf = (s: Standing, { evaluation }: Pick<Baseline, 'evaluation'>, revision = s.revision): string[] =>
  (s.format < TAKES_POLICY || !evaluation || s.recheck ? [] : [JSON.stringify({ ...evaluation, candidate: { ...evaluation.candidate, ...(revision === undefined ? {} : { revision }) } })]);

/** Has the server carry out what is no part of a save. `committed` is the design that was on screen. */
export async function carryOut(c: Connection, s: Standing, act: GovernedAct, committed: InstanceDesign): Promise<void> {
  switch (act.kind) {
    case 'approve': return call(c, 0, 'approve', s.project, s.commit, checksum(committed), s.policy, s.decisions, act.role);
    case 'revoke': return call(c, 0, 'revoke_approval', s.project, act.event, act.reason);
    case 'release':
      if (tooDeep(act.release.validation)) throw new ActRefused(0, deepText('What the checks found'));
      return call(c, 0, 'release', s.project, s.commit, checksum(committed), s.policy, act.release.label, JSON.stringify(act.release.validation ?? null), act.release.generator ?? null, act.next ?? null, ...evidenceOf(s, act.release));
    case 'withdraw': return call(c, 0, 'decide', s.project, act.finding, null, act.reason);
    case 'right':
      if (act.right === 'check' && act.give && s.format < TAKES_POLICY) throw new ActRefused(0, POLICY_WAITS);
      return call(c, 0, 'set_right', s.project, act.account, act.right, act.role ?? '', act.give, act.reason).catch((e) => {
      // The server does not say which of its reasons it is, and most often it is a letter.
      throw e instanceof ActRefused && e.why === NO_RIGHTS_HERE ? new ActRefused(0, `${e.why} ${CHECK_ACCOUNT}`) : e;
    });
    case 'rules':
      if (act.seen !== s.policy) throw new ActRefused(0, 'The rules were changed by somebody else meanwhile. Look at them, and change them again.');
      if (s.format < TAKES_POLICY) {
        if (act.policy !== undefined) throw new ActRefused(0, POLICY_WAITS);
        return call(c, 0, 'set_policy', s.project, act.required, act.selfApproval, act.reason);
      }
      // The number once more, as somebody can be first by a moment.
      return call(c, 0, 'set_policy', s.project, act.required, act.selfApproval, act.reason, act.policy === undefined ? null : JSON.stringify(act.policy), act.seen);
    // A page of another version than the host. To say nothing would look as if it had been done.
    default: throw new Error(`Nothing was written. This version of ICD Workbench does not know the action "${String((act as { kind?: unknown }).kind)}". Reload the window.`);
  }
}

/** How many of a list are given at once. */
const PAGE = 100;

export async function answerTo(c: Connection, { project, format }: Standing, question: Exclude<Question, { about: 'mark' }>, name: string): Promise<Answer> {
  const texts = async (sql: string) => (await c.query(sql, [project])).rows.map((r) => r.x as string);
  /** The newest before a number, one more than are given, to see whether there are any. */
  const page = async <T>(sql: string, before: number | undefined) => {
    const list = (await c.query(`${sql} and ($2::bigint is null or number < $2) order by number desc limit ${PAGE + 1}`, [project, before ?? null])).rows.map((r) => r.x as T);
    return { list: list.slice(0, PAGE), more: list.length > PAGE };
  };
  switch (question.about) {
    case 'protection': return { about: 'protection', answer: { problems: await texts(`select ${GOVERNED}.problems($1) as x`), altered: await texts(`select ${GOVERNED}.verify($1) as x`) } };
    case 'rights': return {
      about: 'rights',
      answer: (await c.query(`select json_build_object('account', r.login, 'right', r.what, 'role', r.role, 'holds', exists (select from pg_catalog.pg_roles a where a.rolname = r.login and a.oid = r.login_id)) as x
        from ${GOVERNED}.rights r where project_id = $1 order by r.login, r.what, r.role`, [project])).rows.map((r) => r.x as HeldRight),
    };
    case 'report': {
      if (format < TAKES_POLICY) throw new Error(POLICY_WAITS);
      const [row] = (await c.query(`select report from ${GOVERNED}.evidence where project_id = $1 and number = $2`, [project, question.event])).rows;
      if (!row) throw new Error('There is no report of a second check under this event.');
      return { about: 'report', answer: row.report as CheckReport };
    }
    case 'history': return { about: 'history', answer: auditJson(auditOf(name, await historyOf(c, project), null)) };
    // What a warning said and how each earlier record was sealed is left out: a list is for reading.
    case 'events': return {
      about: 'events',
      answer: await page<GovernedEvent>(`select json_strip_nulls(json_build_object('number', number, 'at', at, 'account', login, 'action', action, 'reason', data ->> 'reason', 'revision', data ->> 'revision',
        'checksum', case when action <> 'decide' then coalesce(data ->> 'checksum', data ->> 'after') end, 'role', nullif(data ->> 'role', ''), 'approval', data -> 'approval', 'label', data ->> 'label', 'about', data ->> 'about', 'to', data ->> 'to', 'right', data ->> 'right',
        'given', data -> 'given', 'passed', data -> 'passed', 'checker', data -> 'checker', 'required', data -> 'required', 'selfApproval', data -> 'selfApproval', 'manager', data ->> 'manager', 'accounts', (select json_agg(distinct case when action = 'confirmed' then format(case when a ->> 'to' is null then '%s (%s) has no account' else '%s (%s) is %s' end, a ->> 'login', a ->> 'loginId', a ->> 'to') else a ->> 'login' end) from json_array_elements(data -> 'accounts') a)))::jsonb
        || case when action = 'decide' then jsonb_build_object('accepted', json_typeof(data -> 'after') = 'object') else '{}' end
        -- As they are: a field that is null is part of a release policy.
        || case when json_typeof(data -> 'releasePolicy') = 'object' then jsonb_build_object('policy', data -> 'releasePolicy') else '{}' end
        || case when json_typeof(data -> 'before' -> 'releasePolicy') = 'object' then jsonb_build_object('policyBefore', data -> 'before' -> 'releasePolicy') else '{}' end as x from ${GOVERNED}.events where project_id = $1`, question.before),
    };
    case 'refusals': return { about: 'refusals', answer: await page<Refusal>(`select json_build_object('number', number, 'at', at, 'account', login, 'tried', tried, 'why', why) as x from ${GOVERNED}.refused where project_id = $1`, question.before) };
  }
}

/** Asks the server for one act after the other. The first that it refuses ends it. */
export async function perform(c: Connection, standing: Standing, acts: Act[]): Promise<void> {
  // As seen by whoever saves. What this save does itself moves them on.
  let { commit, decisions, revision } = standing;
  const { project, policy } = standing;
  for (const [i, act] of acts.entries()) {
    switch (act.kind) {
      case 'decide': {
        const { about, decision } = act;
        await call(c, i, 'decide', project, about, JSON.stringify(decision), decision.reason);
        decisions += 1;
        break;
      }
      case 'commit':
        await call(c, i, 'commit', project, commit, JSON.stringify(act.record), JSON.stringify(act.design));
        commit += 1;
        revision = act.record.rev;
        break;
      case 'approve':
        // It was given under the release policy that was on screen.
        if (standing.policySum && act.approval.policy !== standing.policySum) throw new ActRefused(i, 'The rules for approvals changed.');
        await call(c, i, 'approve', project, commit, act.approval.checksum, policy, decisions, act.approval.role);
        break;
      case 'release': {
        const { label, checksum: sum, validation, generator } = act.release;
        // The page can say what it likes: the server holds the evaluation against its own policy and design.
        await call(c, i, 'release', project, commit, sum ?? null, policy, label, JSON.stringify(validation ?? null), generator ?? null, typeof act.next === 'string' ? act.next : null, ...evidenceOf(standing, act.release, revision));
      }
    }
  }
}
