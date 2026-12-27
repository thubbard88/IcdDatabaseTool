import { useMemo, type ReactNode } from 'react';
import { baselineDesign } from '../../../core/baselines';
import type { Finding } from '../../../core/checks';
import { signedBy, sortFindings, tally } from '../../../core/dispositions';
import { healthOf } from '../../../core/health';
import { withBusTypes } from '../../../core/protocols';
import { Go } from '../../lib/router';
import { plural } from '../../../core/routing';
import { checksOf, deliveriesOf } from '../../../core/shared';
import type { Project } from '../../../core/model/types';
import { HealthCounts } from '../../screens/Health';
import { Lines } from '../Lines';
import { Reasons } from '../policy/Reasons';
import { evaluateRelease, type Reason } from '../../../core/releaseEvaluation';
import { checkStanding, missingRoles } from '../../../core/governed';
import type { Governed } from '../../../core/model/governed';
import { hasPolicy } from '../../../core/releasePolicy';
import { LostCoverage } from '../review/LostCoverage';
import { Level, Panel } from '../ui';

const missing = (role: string): Reason => ({
  key: `approvals:${role}`, rule: 'approvals', effect: 'blocks', nature: 'failing', item: role, text: 'This approval is missing for the committed design.', mend: 'Somebody with the right to approve it gives it, in step 3 or on Baselines.',
});

/** Health and Checks for the candidate. Both are worked out where they always are; this only brings them together. */
export function AssessmentStep({ base, against, unsaved, saved = base, governed }: { base: Project; /** Label of the baseline to compare with, or ''. */ against: string; unsaved?: ReactNode; saved?: Project; governed?: Governed }) {
  const evaluation = useMemo(() => {
    if (!hasPolicy(base) && !hasPolicy(saved)) return undefined;
    const found = evaluateRelease(base, saved, undefined, { recheck: checkStanding(governed) });
    // Where the project is governed, the server says which approvals are missing, not the records in the file.
    return governed ? { ...found, reasons: [...found.reasons.filter((r) => r.rule !== 'approvals'), ...missingRoles(governed).map(missing)] } : found;
  }, [base, saved, governed]);
  const blocking = evaluation?.reasons.filter((r) => r.effect === 'blocks').length ?? 0;
  const report = checksOf(base);
  const health = useMemo(() => withBusTypes(base.busTypes, () => healthOf(base, report, deliveriesOf(base))), [base, report]);
  const sorted = useMemo(() => sortFindings(report, base.dispositions), [report, base.dispositions]);
  const before = baselineDesign(base, against);
  const { errors, warnings, reopened } = tally(sorted);
  const earlier = new Set(sorted.stale.map((x) => x.finding.id));
  const link = (f: Finding) => <Go to="checks" target={{ finding: f.id }} aria-label={`Open in Checks: ${f.item}, ${f.text}`}>Open in Checks</Go>;
  return (
    <div className="as-body">
      <div className="as-main">
        {evaluation ? (
          <p className={`callout ${blocking ? 'error' : 'ok'}`} role="status">
            {blocking ? `${plural(blocking, 'reason')} ${blocking === 1 ? 'blocks' : 'block'} the release by its release policy.` : 'Nothing that the release policy judges blocks the release.'}
          </p>
        ) : (
          <p className={`callout ${errors ? 'error' : 'ok'}`} role="status">
          {errors ? `${plural(errors, 'error')} open. An error always blocks a release.` : 'No error is open, so nothing here blocks the release.'}{warnings > 0 && ` ${plural(warnings, 'open warning')} ${warnings === 1 ? 'does' : 'do'} not block it, but ${warnings === 1 ? 'is' : 'are'} recorded in it.`}
        </p>
        )}
        {evaluation && <Reasons evaluation={evaluation} />}
        <Panel title="What has been verified" note="Select a count to see what is in it, with its evidence"><HealthCounts health={health} /></Panel>
        {before && <LostCoverage key={against} readOnly always before={before} since={`baseline ${against}`} project={base} />}
        <Panel title="Open findings" note={`${plural(errors, 'error')}, ${plural(warnings, 'warning')}${reopened ? `, ${reopened} accepted before on other evidence` : ''}`}>
          <Lines none="Nothing is open." items={sorted.open.filter((f) => f.level !== 'Info')} keyOf={(f) => f.id} line={(f) => <><Level level={f.level} /> <strong>{f.item}</strong>: {f.text}{earlier.has(f.id) && ' It was accepted before, on other evidence.'} {link(f)}</>} />
        </Panel>
        <Panel title="Accepted warnings" note={`${sorted.accepted.length}`}>
          {unsaved}
          <Lines none="None." items={sorted.accepted} keyOf={(a) => a.finding.id} line={({ finding: f, decision: d }) => <><strong>{f.item}</strong>: {f.text}<div className="muted">Accepted by {signedBy(d)}: {d.reason}</div></>} />
        </Panel>
        <Panel title="Not assessed" note={`${report.unassessed.length}`}>
          <Lines none="Everything could be judged." items={report.unassessed} keyOf={(u, i) => `${i}/${u.item}`} line={(u) => <><strong>{u.item}</strong>: {u.text} <Go to={u.where} param={u.param} aria-label={`Open ${u.item}`}>Open</Go></>} />
        </Panel>
      </div>
    </div>
  );
}
