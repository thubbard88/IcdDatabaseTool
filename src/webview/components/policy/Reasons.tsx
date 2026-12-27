import { useMemo } from 'react';
import type { Finding } from '../../../core/checks';
import { blockedText } from '../../../core/baselines';
import type { Project } from '../../../core/model/types';
import { blockersIn, type Evaluation, type Reason } from '../../../core/releaseEvaluation';
import { policyIn, type Rule } from '../../../core/releasePolicy';
import { checksOf } from '../../../core/shared';
import { namesOf, unmarkText } from '../../../core/stored/names';
import { leavesPolicy } from '../../../core/provable';
import { stepOfReason, STEPS, type StepId } from '../../lib/prepareRelease';
import { Go } from '../../lib/router';
import { Lines } from '../Lines';
import { ToPolicy } from '../timing/WayNote';
import { Panel } from '../ui';

const GROUPS: [effect: Reason['effect'], title: string, none?: string][] = [
  ['blocks', 'Blocks the release', 'Nothing blocks it.'], ['reported', 'Listed, does not block'], ['optional', 'Optional files that will be skipped'], ['accepted', 'Accepted with a reason'],
];

/** The finding in Checks that a reason is about, or undefined where it is about none, or that is gone. Names are looked up only for the lines that are shown. */
function useFindings(project: Project | undefined): (r: Reason) => Finding | undefined {
  return useMemo(() => {
    if (!project) return () => undefined;
    let all: Map<string, Finding> | undefined;
    let names: ReturnType<typeof namesOf>;
    return (r: Reason) => {
      if (!['errors', 'receivers', 'bindings', 'warnings'].includes(r.rule)) return undefined;
      names ??= namesOf(project, project);
      all ??= new Map(checksOf(project).findings.map((f) => [f.id, f]));
      return all.get(unmarkText(names, r.key.slice(r.rule.length + 1)));
    };
  }, [project]);
}

interface Props {
  evaluation: Evaluation;
  /** The project that is judged, for the links to Checks. Without it the links lead only to the records. */
  project?: Project;
  /** The step of Prepare a baseline release that shows it. What another step settles is then listed apart. */
  step?: StepId;
}

/** What `evaluateRelease` found by the release policy, in its own words and order. */
export function Reasons({ evaluation, project, step }: Props) {
  const findingOf = useFindings(project);
  const rules = project && policyIn(project)?.policy?.rules;
  const line = (r: Reason) => {
    const finding = findingOf(r);
    const blocks = r.effect === 'blocks';
    const about = `${r.item}: ${r.text}`;
    // An error, and what the policy blocks for good, can only be mended.
    const accept = blocks && finding?.level === 'Warning' && rules?.[r.rule as Rule] === 'settle';
    const open = blocks && finding ? 'Mend' : 'Open';
    return (
      <div data-reason={r.key} data-effect={r.effect}>
        <strong>{r.item}</strong>: {r.text}
        <div className="muted">{r.mend}</div>
        {r.place && <Go to={r.place.screen} param={r.place.param} target={r.place.target} aria-label={`${open} ${about}`}>{open}</Go>}
        {blocks && leavesPolicy(r.mend) && <> <ToPolicy /></>}
        {finding && <> <Go to="checks" target={{ finding: finding.id }} aria-label={`${accept ? 'Accept' : 'Open'} in Checks: ${about}`}>{accept ? 'Accept in Checks' : 'Open in Checks'}</Go></>}
        {/* A loss is accepted where it is listed with the last baseline, not on the record itself. */}
        {blocks && (r.rule === 'coverage' || r.rule === 'retired') && <> <Go to="baselines" target={{ show: 'compare' }}>Accept it on Baselines</Go></>}
      </div>
    );
  };
  const panel = (key: string, title: string, reasons: Reason[], none = '') => <Panel key={key} title={title} note={`${reasons.length}`}><Lines none={none} items={reasons} keyOf={(r) => r.key} line={line} /></Panel>;
  const blocking = evaluation.reasons.filter((r) => r.effect === 'blocks');
  return (
    <>
      {step === undefined && <p>{blocking.length ? `${blockedText(blockersIn(evaluation))}.` : 'Nothing blocks the release.'}</p>}
      {GROUPS.map(([effect, title, none]) => {
        const here = evaluation.reasons.filter((r) => r.effect === effect && (effect !== 'blocks' || step === undefined || stepOfReason(r) === step));
        return here.length || none ? panel(effect, title, here, blocking.length > here.length ? 'Nothing in this step.' : none) : null;
      })}
      {step !== undefined && STEPS.filter((s) => s.id !== step).map((s) => {
        const there = blocking.filter((r) => stepOfReason(r) === s.id);
        return there.length > 0 && panel(`step ${s.id}`, `Blocks the release, settled in step ${s.id}`, there);
      })}
      {!evaluation.base && <p style={{ fontSize: 13 }}>This is the first release, so there is nothing to compare with for lost coverage.</p>}
    </>
  );
}
