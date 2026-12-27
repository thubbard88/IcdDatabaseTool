import { FORM } from './stored/names';
import { keptToShow } from './stored/records';
import type { Baseline, Disposition, Project } from './model/types';
import { approvalsAt } from './approvals';
import { plainBlockers, type Blocker } from './blockers';
import { runChecks } from './checks';
import { isAboutCoverage, sortFindings, tally } from './dispositions';
import { lostCoverage, sortCoverage } from './lostCoverage';
import { nameProblem } from './people';
import { baselineDesign, candidateOf, GENERATOR, labelProblem, type Candidate } from './released';
import { blockersIn, evaluateRelease, type Standing } from './releaseEvaluation';
import { hasPolicy, rulingOf, type Numbered } from './releasePolicy';

export * from './released';
export { blockedText, sameAsLast, sameDesignText, type Blocker } from './blockers';

/** Releases: frozen copies of the committed design. What they hold, and what is exported from them, is in released.ts. */

/**
 * What stands in the way of releasing the project as it is now. `stored` is the
 * project as last saved, whose rule on missing approvals holds until another is saved. `beside`: what the server of a governed
 * project says of the second check, see `checkStanding`.
 */
export const releaseBlockers = (p: Project, stored: Project = p, beside: Beside = {}): string[] => blockersOf(p, stored, beside).map((x) => x.text);
type Beside = Pick<Standing, 'recheck'>;

/** The same, with what each is about. With a release policy they are the blocking reasons of the evaluation, put together by kind. */
export function blockersOf(p: Project, stored: Project = p, beside: Beside = {}): Blocker[] {
  return hasPolicy(p) || hasPolicy(stored) ? blockersIn(evaluateRelease(p, stored, undefined, beside)) : plainBlockers(p, stored);
}

/** Decisions that hold about what was lost since the last release. Another release has none of them, as it is what the next one is compared with. */
export function acceptedLosses(p: Project): Disposition[] {
  const last = p.dispositions?.some((d) => isAboutCoverage(d.finding)) ? p.baselines[0] : undefined;
  const before = last && baselineDesign(p, last.label);
  return before ? sortCoverage(lostCoverage(before, keptToShow(p).committed), p.dispositions).accepted.map((a) => a.decision) : [];
}

/** "2.3" gives "2.4"; "Rev B" is left for the user to choose. */
const following = (label: string) => label.replace(/(\d+)(?!.*\d)/, (n) => String(Number(n) + 1));

/**
 * Freezes the committed design under a label. Everything is checked again
 * here, against the project as it is at this moment; on any failure the
 * project comes back untouched.
 */
export function release(p: Project, candidate: Candidate, label: string, actor: string, now: string, stored: Project = p, beside: Beside = {}): { project: Project; error?: string } {
  const fail = (error: string) => ({ project: p, error });
  const bad = labelProblem(p, label);
  if (bad) return fail(bad);
  if (!actor.trim()) return fail('Say who is releasing it.');
  const badName = nameProblem(actor);
  if (badName) return fail(badName);
  const evaluation = hasPolicy(p) || hasPolicy(stored) ? evaluateRelease(p, stored, undefined, beside) : undefined;
  const blockers = (evaluation ? blockersIn(evaluation) : plainBlockers(p, stored)).map((x) => x.text);
  if (blockers.length) return fail(`Not released: ${blockers.join(' and ')}.`);
  const current = candidateOf(p);
  if (current.revision !== candidate.revision || current.checksum !== candidate.checksum) return fail(`Not released: the committed design changed since you opened this release (${candidate.revision} to ${current.revision}). Review it and try again.`);
  const report = runChecks(p);
  const sorted = sortFindings(report, p.dispositions);
  const { errors, warnings, accepted, reopened } = tally(sorted);
  const name = label.trim();
  const baseline: Baseline = {
    label: name, format: FORM, state: 'Released', date: now, id: `${name}-${current.revision}-${current.checksum.slice(0, 12)}`, revision: current.revision, actor: actor.trim(),
    checksum: current.checksum, generator: GENERATOR,
    // The decisions are copied, so withdrawing one later does not rewrite what was released.
    validation: { errors, warnings, unassessed: report.unassessed.length, accepted, reopened, decisions: [...sorted.accepted.map((a) => a.decision), ...acceptedLosses(p)] },
    approvals: approvalsAt(p),
    ...(evaluation?.policy ? { policy: { number: evaluation.policy.number, checksum: evaluation.policy.checksum, effective: (rulingOf(p) as Numbered).effective }, evaluation } : {}),
    snapshot: structuredClone(keptToShow(p).committed),
  };
  return {
    project: {
      ...p, baseline: name, baselineLabel: `Baseline ${name} + working copy`, nextRelease: following(name),
      baselines: [baseline, ...p.baselines.map((b) => ({ ...b, state: 'Superseded' as const }))],
    },
  };
}

