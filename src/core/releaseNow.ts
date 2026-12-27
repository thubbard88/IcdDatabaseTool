import { plainBlockers, type Blocker } from './blockers';
import { checkStanding, missingRoles } from './governed';
import type { Evaluation, Reason } from './model/evaluation';
import type { Governed } from './model/governed';
import type { Project } from './model/types';
import { blockersIn, evaluateRelease } from './releaseEvaluation';
import { hasPolicy } from './releasePolicy';
import { list, plural } from './routing';

/**
 * What stands in the way of releasing the project that is open, for every screen that says it: Baselines and each step of
 * Prepare a baseline release. All of them count here, so that they have one number for one release.
 */
export interface ReleaseNow {
  /** One of each kind, for `blockedText`. */
  blockers: Blocker[];
  /** The reasons behind them, where the project has a release policy. */
  evaluation?: Evaluation;
}

const missing = (role: string): Reason => ({
  key: `approvals:${role}`, rule: 'approvals', effect: 'blocks', nature: 'failing', item: role, text: 'This approval is missing for the committed design.', mend: 'Somebody with the right to approve it gives it, in step 3 or on Baselines.',
});

/** `saved` is the project as last stored. In a governed project the server says which approvals are missing, and it knows only the accepted warnings that are saved. */
export function releaseNow(p: Project, saved: Project = p, governed?: Governed): ReleaseNow {
  const judged = governed && p.dispositions !== saved.dispositions ? { ...p, dispositions: saved.dispositions } : p;
  const roles = governed ? missingRoles(governed) : [];
  if (!hasPolicy(judged) && !hasPolicy(saved)) {
    const found = plainBlockers(judged, saved);
    if (!governed) return { blockers: found };
    const others = found.filter((b) => b.kind !== 'approvals' && !(roles.length && b.kind === 'same'));
    return { blockers: [...others, ...(roles.length ? [{ kind: 'approvals' as const, text: `${plural(roles.length, 'missing approval')} (${list(roles)})` }] : [])] };
  }
  const found = evaluateRelease(judged, saved, undefined, { recheck: checkStanding(governed) });
  const reasons = governed ? [...found.reasons.filter((r) => r.rule !== 'approvals'), ...roles.map(missing)] : found.reasons;
  // Whatever else is settled makes another release of it, but for the second check, which changes nothing.
  const more = reasons.some((r) => r.effect === 'blocks' && r.rule !== 'recheck' && r.key !== 'standing:same');
  const told = more ? reasons.filter((r) => r.key !== 'standing:same') : reasons;
  const evaluation: Evaluation = { ...found, result: told.some((r) => r.effect === 'blocks') ? 'blocked' : 'passes', reasons: told };
  return { blockers: blockersIn(evaluation), evaluation };
}
