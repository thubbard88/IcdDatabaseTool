import { useEffect, useMemo, useRef } from 'react';
import { sortFindings } from '../../../core/dispositions';
import { outcomeOf, useReview, type Outcome } from '../../lib/review';
import { navigate, travel, useReturn, type Route } from '../../lib/router';
import { missingParts, type MissingPart } from '../../../core/targets';
import { AnalysisNote, useAnalysis } from '../../model/analysis';
import { useProject } from '../../model/store';
import { Page, PageHead } from '../ui';

/** Goes to the list and, if the way here was not through it, says which finding to show there. */
function useBack(finding: string): () => void {
  const [review, change] = useReview();
  const back = useReturn();
  return () => {
    if (review.opened?.finding !== finding) change({ opened: { finding, item: finding, order: [] } });
    // The list as it was left, where the way here started on it.
    if (back?.route.screen === 'checks') travel(back.to);
    else navigate('checks');
  };
}

/** Above any screen that was opened from a finding: which one, how it stands now, and the way back. */
export function BackToReview({ route, finding: id }: { route: Route; finding: string }) {
  const { project } = useProject();
  const [review] = useReview();
  const back = useBack(id);
  const { results } = useAnalysis();
  const sorted = useMemo(() => results && sortFindings(results.report, project.dispositions), [results, project.dispositions]);
  const { kind, finding, missing }: Partial<Outcome> & Pick<Outcome, 'missing'> = sorted ? outcomeOf(project, sorted, id, route) : { missing: [] };
  const item = finding?.item ?? (review.opened?.finding === id ? review.opened.item : id);

  // The link that was followed is gone from the page. Unless the screen has put the focus on the record, start here.
  const about = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) about.current?.focus({ preventScroll: true });
  }, [route]);

  return (
    <section className="review-bar" aria-label="Review">
      <p ref={about} tabIndex={-1}>
        {kind === 'open' && <>Opened from Checks: <strong>{item}</strong> <span className={finding!.level === 'Error' ? 'error' : finding!.level === 'Warning' ? 'warn' : undefined}>({finding!.level}, still open)</span>. {finding!.text}</>}
        {kind === 'accepted' && <>Opened from Checks: <strong>{item}</strong> (accepted with a reason). {finding!.text}</>}
        {kind === 'resolved' && <><span className="ok">Resolved:</span> the checks no longer find a problem with <strong>{item}</strong>.</>}
        {kind === 'removed' && <><span className="warn">No longer reported:</span> <strong>{item}</strong>, because its record was removed.</>}
        {missing.length > 0 && <span className="warn"> {missing.map((m) => m.text).join(' ')}</span>}
      </p>
      <AnalysisNote />
      <button type="button" className="btn primary" onClick={back}>Back to Checks</button>
    </section>
  );
}

/** Instead of the screen, when the record the finding pointed at is not there. The screen would show some other record. */
export function TargetGone({ finding, missing }: { finding: string; missing: MissingPart[] }) {
  const back = useBack(finding);
  return (
    <Page>
      <PageHead title="This record cannot be opened" lede="It was removed or changed after the finding was reported, so nothing else is shown in its place." />
      <ul style={{ margin: 0, paddingLeft: 18 }}>{missing.map((m) => <li key={m.kind + m.id}>{m.text}</li>)}</ul>
      <div className="row">
        <button type="button" className="btn primary" onClick={back}>Recheck</button>
        <span className="muted" style={{ fontSize: 13 }}>Runs every rule on the project as it is now and shows what became of the finding.</span>
      </div>
    </Page>
  );
}

/** What to show instead of the screen, if anything. A part that goes while the screen is open is only named in the bar. */
export function useGone(route: Route): MissingPart[] {
  const { project } = useProject();
  const missing = route.target?.finding ? missingParts(project, route) : [];
  const entered = useRef({ route, broken: missing.length > 0 });
  if (entered.current.route !== route) entered.current = { route, broken: missing.length > 0 };
  return entered.current.broken || missing.some((m) => m.main) ? missing : [];
}
