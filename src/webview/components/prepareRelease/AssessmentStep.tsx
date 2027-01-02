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
import { blockedText } from '../../../core/baselines';
import { committedView, reviewedNow } from '../../lib/prepareRelease';
import type { Governed } from '../../../core/model/governed';
import { RunsSinceBaseline } from '../blocks/HowItRuns';
import { LostCoverage } from '../review/LostCoverage';
import { Level, Panel } from '../ui';

/** Health and Checks for the candidate. Both are worked out where they always are; this only brings them together. */
export function AssessmentStep({ base: working, against, unsaved, saved = working, governed }: { base: Project; /** Label of the baseline to compare with, or ''. */ against: string; unsaved?: ReactNode; saved?: Project; governed?: Governed }) {
  const { evaluation, blockers } = useMemo(() => reviewedNow(working, saved, governed), [working, saved, governed]);
  // What is not committed is no part of what is looked at here.
  const base = committedView(working);
  const report = checksOf(base);
  const health = useMemo(() => withBusTypes(base.busTypes, () => healthOf(base, report, deliveriesOf(base))), [base, report]);
  const sorted = useMemo(() => sortFindings(report, base.dispositions), [report, base.dispositions]);
  const listed = evaluation?.reasons.filter((r) => r.rule === 'open').length ?? 0;
  const before = baselineDesign(base, against);
  const { errors, warnings, reopened } = tally(sorted);
  const earlier = new Set(sorted.stale.map((x) => x.finding.id));
  const link = (f: Finding) => <Go to="checks" target={{ finding: f.id }} aria-label={`Open in Checks: ${f.item}, ${f.text}`}>Open in Checks</Go>;
  return (
    <div className="as-body">
      <div className="as-main">
        {evaluation ? (
          <p className={`callout ${blockers.length ? 'error' : 'ok'}`} role="status">{blockers.length ? `${blockedText(blockers)}.` : 'Nothing that the release policy judges blocks the release.'}</p>
        ) : (
          <p className={`callout ${errors ? 'error' : 'ok'}`} role="status">
          {errors ? `${plural(errors, 'error')} open. An error always blocks a release.` : 'No error is open, so nothing here blocks the release.'}{warnings > 0 && ` ${plural(warnings, 'open warning')} ${warnings === 1 ? 'does' : 'do'} not block it, but ${warnings === 1 ? 'is' : 'are'} recorded in it.`}
        </p>
        )}
        {evaluation && <>{unsaved}<Reasons evaluation={evaluation} project={base} step={2} />
          {listed > 0 && report.unassessed.length > listed && <p style={{ fontSize: 13 }}>Checks counts {report.unassessed.length} that are not assessed. Those that say the same are one line here, so there are {listed} lines.</p>}
        </>}
        <Panel title="What has been verified" note="Select a count to see what is in it, with its evidence"><HealthCounts health={health} /></Panel>
        {/* With a release policy each of these is among its reasons above, and is listed once. */}
        {before && evaluation?.base?.label !== against && <LostCoverage key={against} readOnly always before={before} since={`baseline ${against}`} project={base} />}
        <RunsSinceBaseline project={base} />
        {!evaluation && <>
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
        </>}
      </div>
    </div>
  );
}
