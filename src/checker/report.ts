import { baselineDesign, candidateProject, exportProblem, sumOf } from '../core/baselines';
import { sortFindings, tally } from '../core/dispositions';
import { lossesBetween } from '../core/lostCoverage';
import type { Baseline, Project } from '../core/model/types';
import { evaluation, judgeContent, type Evaluation, type Subject } from '../core/releaseEvaluation';
import { effectivePolicy, readReleasePolicy } from '../core/releasePolicy';
import { checksOf } from '../core/shared';
import { namesOf, stored, unmarkText } from '../core/stored/names';
import { keptDesign } from '../core/stored/records';
import { NotChecked, type Checker, type Reading } from './server';

/**
 * What the checker finds: the reasons of the one evaluator (core/releaseEvaluation.ts), on what it read by itself. It asks nobody
 * else what the checks found, and takes no checksum from the database: it works that out from the design.
 */

/** What the server keeps. `validation` is what a release says that the checks found, with the accepted warnings under their stored names. */
export interface Report extends Evaluation { checker: Checker; validation: NonNullable<Baseline['validation']> }

/** Undefined where the policy of the project asks for no second check. */
export function reportOn(r: Reading, checker: Checker): { checksum: string; report: Report } | undefined {
  if (r.policy === undefined) return undefined;
  const { policy, error } = readReleasePolicy(r.policy);
  if (!policy) throw new NotChecked(error);
  const { recheck } = policy;
  if (!recheck) return undefined;
  // The server refuses it too. Said here, before a large project is worked through for nothing.
  if (recheck.version !== checker.version) throw new NotChecked(`This project asks for checker ${recheck.version}, and this is ${checker.version}.`);
  if (recheck.sha256 !== checker.sha256) throw new NotChecked(`This project asks for another file of checker ${checker.version}: the one with the SHA-256 ${recheck.sha256}. This file has ${checker.sha256}.`);
  const effective = effectivePolicy(policy, { approvals: r.approvals, selfApproval: r.selfApproval })!;
  const subject: Subject = { design: r.design, dispositions: r.dispositions, ...(r.last ? { base: baseOf(r, r.last) } : {}), policy: effective };
  return {
    checksum: sumOf(r.design),
    report: { ...evaluation(subject, judgeContent(subject), r.revision, { number: r.policyNumber, effective }), checker, validation: validationOf(subject) },
  };
}

function baseOf(r: Reading, last: Baseline): Subject['base'] {
  // What was lost is held against it, so it has to be what was released.
  const altered = last.snapshot && exportProblem(last);
  if (altered) throw new NotChecked(altered);
  const design = last.snapshot && baselineDesign({ ...candidateProject(r.design, { oldNames: r.oldNames as Project['oldNames'] }), baselines: [last] }, last.label);
  return { label: last.label, checksum: last.checksum ?? '', ...(design ? { design: keptDesign(design) } : {}) };
}

/** As `release` of core/baselines.ts counts them. The names are those of the server, which looks each decision up by its own. */
function validationOf({ design, dispositions, base }: Subject): Report['validation'] {
  const bare = candidateProject(design);
  const names = namesOf(bare, stored(bare));
  const say = (text: string) => unmarkText(names, text);
  const shown = dispositions.map((d) => ({ ...d, finding: say(d.finding), item: say(d.item), text: say(d.text), evidence: say(d.evidence) }));
  const asStored = new Map(shown.map((d, i) => [d, dispositions[i]]));
  const p: Project = { ...bare, dispositions: shown };
  const report = checksOf(p);
  const sorted = sortFindings(report, shown);
  const lost = base?.design ? sortFindings({ findings: lossesBetween(base.design, p) }, shown).accepted : [];
  const { errors, warnings, accepted, reopened } = tally(sorted);
  return { errors, warnings, unassessed: report.unassessed.length, accepted, reopened, decisions: [...sorted.accepted, ...lost].map((a) => asStored.get(a.decision)!) };
}
