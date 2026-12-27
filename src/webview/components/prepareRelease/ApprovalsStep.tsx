import { useMemo } from 'react';
import { approvalsLacking, approvalStates, approvedRevision, NOT_VERIFIED, underOtherPolicy } from '../../../core/approvals';
import { hasPolicy } from '../../../core/releasePolicy';
import { blocksRelease, rolesAsked } from '../../../core/releaseRule';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import '../narrowRows.css';
import { Approvals } from '../governed/Approvals';
import { missingRoles } from '../../../core/governed';
import { releaseNow } from '../../../core/releaseNow';
import { STEP_OF, type StepId } from '../../lib/prepareRelease';
import { SecondCheck } from '../governed/SecondCheck';
import { useProject } from '../../model/store';
import { localDay } from '../../../core/day';

/** Who approved the candidate. An approval is recorded on Baselines, as always. */
export function ApprovalsStep({ base, saved, go }: { base: Project; saved: Project; /** Leads to the step where something is settled. */ go?: (to: StepId) => void }) {
  const strict = blocksRelease(base, saved);
  const states = useMemo(() => new Map(approvalStates(base).map((s) => [s.role, s])), [base]);
  // Without the block only the approvals that are asked for now are named in the release.
  const roles = strict ? rolesAsked(base, saved) : base.approvals;
  const lacking = useMemo(() => approvalsLacking(base, strict ? saved : base), [base, saved, strict]);
  const { governed } = useProject().source;
  const { blockers } = useMemo(() => releaseNow(base, saved, governed), [base, saved, governed]);
  const said = (b: (typeof blockers)[number]) => (b.kind === 'recheck' && governed?.check?.says) || (governed && b.kind === 'approvals' ? `These approvals are missing: ${list(missingRoles(governed))}.` : b.text[0].toUpperCase() + b.text.slice(1));
  const stopping = !blockers.length ? <p className="ok">Nothing blocks it.</p> : (
    <ul className="as-list error">
      {blockers.map((b) => { const step = STEP_OF[b.kind]; return <li key={b.kind}><span>{said(b)}</span>{go && step !== 3 && <> <button type="button" className="sig-link" onClick={() => go(step)}>Go to step {step}</button></>}</li>; })}
    </ul>
  );
  if (governed) {
    return (
      <div className="as-body">
        <div className="as-main">
          <Panel title="What blocks this release">
            {stopping}
            <p className="secondary as-gap" style={{ fontSize: 13 }}>Errors, uncommitted changes, an empty design and a missing approval always block a release.</p>
          </Panel>
          <SecondCheck g={governed} />
          <Approvals g={governed} />
        </div>
      </div>
    );
  }
  return (
    <div className="as-body">
      <div className="as-main">
        <Panel title="What blocks this release">
          {stopping}
          <p className="secondary as-gap" style={{ fontSize: 13 }}>
            Errors, uncommitted changes and an empty design always block a release. {strict ? 'This project also blocks it while an approval is missing.' : 'In this project a missing approval does not block it, but the release says for good which were missing.'}
            {strict && base.missingApprovals !== 'block' && ' The rule was eased, but that is not saved yet, so it still holds.'} The rule is set on <Go to="baselines">Baselines</Go>.
          </p>
        </Panel>
        <Panel title="Approvals" note={roles.length ? `${roles.length - lacking.length} of ${roles.length} given for this revision` : 'None asked for'}>
          {roles.length ? (
            <div className="nr">
              <table className="t" role="table" aria-label="Approvals">
                <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '34%' }}>Approval</th><th scope="col" role="columnheader">For this revision</th></tr></thead>
                <tbody role="rowgroup">
                  {roles.map((role) => {
                    const s = states.get(role);
                    return (
                      <tr role="row" key={role}>
                        <th scope="row" role="rowheader">{role}{!base.approvals.includes(role) && <div className="muted" style={{ fontWeight: 400 }}>Taken off the list, but that is not saved yet</div>}</th>
                        <td role="cell">
                          {s?.current ? <><span className="ok">Approved</span> by {s.current.name} {NOT_VERIFIED}, {localDay(s.current.date)}</> : <span className={strict ? 'error' : 'warn'}>Missing{strict ? ', blocks the release' : ', does not block'}</span>}
                          {s?.earlier.map((r) => <div key={r.checksum} className="muted">{r.name} {NOT_VERIFIED} approved {approvedRevision(base, r)}, {underOtherPolicy(base, r) ? 'under another release policy' : 'which is other content'}</div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : !strict ? <p style={{ fontSize: 13 }}>This project asks for no approvals.</p> : (
            <p className="warn" style={{ fontSize: 13 }}>{hasPolicy(base) || hasPolicy(saved) ? 'The release policy' : 'This project'} blocks a release while an approval is missing, but no approval is asked for. So nobody has to approve this one. <Go to="baselines" target={{ show: 'approvals' }}>Ask for an approval</Go></p>
          )}
          {lacking.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>To record {list(lacking)}, open <Go to="baselines">Approvals on Baselines</Go>. This draft is kept, and a bar at the top leads back to it.</p>}
        </Panel>
      </div>
    </div>
  );
}
