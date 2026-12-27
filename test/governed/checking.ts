import type { Reason } from '../../src/core/releaseEvaluation';
import { PRESETS, presetPolicy, type ReleasePolicy } from '../../src/core/releasePolicy';
import type { Answer, Setting, Who } from './setting';

/** A release policy and a second check, for the tests of governed projects. */

export const CHECKER = { version: '0.0.40', sha256: 'a'.repeat(64) };
export const COUNTS = { errors: 0, warnings: 0 };
export const policyWith = (over: Partial<ReleasePolicy> = {}): ReleasePolicy => ({ ...presetPolicy('controlled', 1), ...over });
/** The same, and it asks for a second check. */
export const RECHECKED = policyWith({ recheck: CHECKER });
/** Values of the strictest preset with one rule less strict. */
export const WEAKER = policyWith({ preset: 'own', rules: { ...PRESETS.controlled.rules, warnings: 'report' }, recheck: CHECKER });
export const reason = (item: string, effect: Reason['effect'] = 'blocks'): Reason => ({ key: `rule/${item}`, rule: 'warnings', effect, nature: 'failing', item, text: 'is not right', mend: 'Mend it.' });

export function checking(s: Setting) {
  /** `seen`: the number of the rules that were looked at, and without one that of now. */
  const setPolicy = async (p: number, policy: unknown, { by = 'manager' as Who, roles = ['Systems', 'Safety'], self = false, seen = undefined as number | null | undefined, why = 'test' } = {}) =>
    s.call(by, 'set_policy', p, roles, self, why, policy === undefined ? null : JSON.stringify(policy), seen === undefined ? await s.rulesSeen(by, p) : seen);
  const row = async (p: number) => (await s.server.sql('select * from icd_governed.projects where project_id = $1', [p]))[0] as { commit_no: number; revision: string; checksum: string; policy_no: number; decisions_no: number; release_policy: ReleasePolicy | null; policy_sum: string | null };
  /** What the program finds of the project as it is now. */
  const report = async (p: number, reasons: Reason[] = [], over: object = {}) => {
    const now = await row(p);
    const last = (await s.server.sql(`select record, data ->> 'checksum' as sum from icd_workbench.baselines where project_id = $1 order by position limit 1`, [p]))[0];
    return {
      policy: { number: now.policy_no, preset: now.release_policy?.preset, checksum: now.policy_sum }, candidate: { revision: now.revision, checksum: now.checksum },
      base: last ? { label: last.record, checksum: last.sum ?? '' } : null, result: reasons.some((r) => r.effect === 'blocks') ? 'blocked' : 'passes', reasons, validation: COUNTS, ...over,
    };
  };
  /** Records a check. `over` puts something else in the place of what is true. */
  const check = async (p: number, found: unknown = undefined, { by = 'checker' as Who, checker = CHECKER as unknown, ...over }: { by?: Who; checker?: unknown; commit?: number; checksum?: string; policy?: number; decisions?: number } = {}) => {
    const now = await row(p);
    return s.call(by, 'record_check', p, over.commit ?? now.commit_no, over.checksum ?? now.checksum, over.policy ?? now.policy_no, over.decisions ?? now.decisions_no, JSON.stringify(checker), JSON.stringify(found === undefined ? await report(p) : found)) as Promise<Answer & { passed?: boolean }>;
  };
  const release = async (p: number, label: string, { by = 'max' as Who, found = COUNTS as object, evaluation = undefined as unknown } = {}) => {
    const now = await row(p);
    return s.call(by, 'release', p, now.commit_no, now.checksum, now.policy_no, label, JSON.stringify(found), 'test', null, evaluation === undefined ? null : JSON.stringify(evaluation));
  };
  const approveAll = async (p: number) => { for (const [who, role] of [['rita', 'Systems'], ['rolf', 'Safety']] as const) { const a = await s.approve(p, who, role); if (!a.ok) throw new Error(a.why); } };
  const name = (who: string, named = true, why = 'test') => s.server.sql('select icd_governed.name_checker($1, $2, $3)', [s.as(who), named, why]);
  const fitting = async (p: number, who: Who = 'eve') => { const [{ n }] = await s.rows(who, 'select icd_governed.fitting_evidence($1) as n', [p]); return n === null ? null : Number(n); };
  const standing = async (project: string, who: Who = 'eve') => (await s.rows(who, 'select icd_governed.standing($1) as x', [project]))[0].x as Record<string, any>;
  const lines = async (f: 'problems' | 'verify', p: number, who: Who = 'manager') => (await s.rows(who, `select icd_governed.${f}($1) as x`, [p])).map((r) => r.x as string);
  /** A governed project with the usual rights, a commit, a policy that asks for a second check, and an account that may do it. */
  const ready = async (policy: unknown = RECHECKED) => {
    const made = await s.governed();
    await s.usualRights(made.id);
    const answers = [await s.right(made.id, 'checker', 'check'), await s.commit(made.id, 'ann', 'r2'), await setPolicy(made.id, policy)];
    const bad = answers.find((a) => !a.ok);
    if (bad) throw new Error(bad.why);
    return made;
  };
  return { setPolicy, row, report, check, release, approveAll, name, fitting, standing, lines, ready };
}
export type Checking = ReturnType<typeof checking>;
