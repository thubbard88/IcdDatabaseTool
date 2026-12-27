import { useMemo } from 'react';
import { sortFindings, tally } from '../../core/dispositions';
import { Go } from '../lib/router';
import { plural } from '../../core/routing';
import { screenLabel } from '../../core/places';
import { healthNow } from '../../core/shared';
import { useAnalysis } from '../model/analysis';
import { useProject } from '../model/store';

/** What is wrong with the design, on every screen: how much failed on Health, and what is open on Checks. */
export function Counts() {
  const { project } = useProject();
  const { state, results } = useAnalysis(true);
  const open = useMemo(() => results && tally(sortFindings(results.report, project.dispositions)), [results, project.dispositions]);
  const failed = useMemo(() => results && healthNow(results.project).rows.reduce((n, r) => n + r.counts.Failed, 0), [results]);
  if (state === 'failed') return <div className="counts"><Go to="checks" className="error">Checks could not be run</Go></div>;
  const old = state === 'pending' ? (results ? ' Being worked out again since your last edit.' : ' Being worked out.') : '';
  const checks = open && `${plural(open.errors, 'open error')}, ${plural(open.warnings, 'open warning')}`;
  return (
    <div className={old ? 'counts old' : 'counts'} role="group" aria-label="Open problems">
      <Go to="health" title={failed === undefined ? `Health.${old}` : `Health: ${failed} items failed. One fault can fail several items, so this is no second count of errors.${old}`} aria-label={failed === undefined ? 'Health, being worked out' : `Health: ${failed} items failed`}>
        {screenLabel('health')} <b className={failed ? 'error' : undefined}>{failed ?? '…'}{failed !== undefined && <span className="long"> {failed === 1 ? 'item' : 'items'}</span>}</b>
      </Go>
      <Go to="checks" title={checks ? `Checks: ${checks}.${old}` : `Checks.${old}`} aria-label={checks ? `Checks: ${checks}` : 'Checks, being worked out'}>
        {screenLabel('checks')} {open ? <><b className={open.errors ? 'error' : undefined}>{open.errors}<span className="long"> {open.errors === 1 ? 'error' : 'errors'}</span></b><span className="between" aria-hidden="true"> · </span><b className={open.warnings ? 'warn' : undefined}>{open.warnings}<span className="long"> {open.warnings === 1 ? 'warning' : 'warnings'}</span></b></> : '…'}
      </Go>
    </div>
  );
}
