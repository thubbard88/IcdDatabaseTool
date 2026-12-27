import { useMemo } from 'react';
import { approvalsLacking, approvalStates, approvedRevision, NOT_VERIFIED, underOtherPolicy } from '../../../core/approvals';
import { blockersOf } from '../../../core/baselines';
import { blocksRelease, rolesAsked } from '../../../core/releaseRule';
import { Go } from '../../lib/router';
import { list } from '../../../core/routing';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { Approvals } from '../governed/Approvals';
import { checkAside, missingRoles } from '../../../core/governed';
import { SecondCheck } from '../governed/SecondCheck';
import { useProject } from '../../model/store';
import { localDay } from '../../../core/day';

/** Who approved the candidate. An approval is recorded on Baselines, as always. */
export function ApprovalsStep({ base, saved }: { base: Project; saved: Project }) {
  const strict = blocksRelease(base, saved);
  const states = useMemo(() => new Map(approvalStates(base).map((s) => [s.role, s])), [base]);
  // Without the block only the approvals that are asked for now are named in the release.
  const roles = strict ? rolesAsked(base, saved) : base.approvals;
  const lacking = useMemo(() => approvalsLacking(base, strict ? saved : base), [base, saved, strict]);
  const { governed } = useProject().source;
  const blockers = useMemo(() => blockersOf(base, saved, { recheck: checkAside(governed) }), [base, saved, !!governed?.check]);
  if (governed) {
    const missing = missingRoles(governed);
    const stopping = [...blockers.filter((b) => b.kind !== 'approvals').map((b) => b.text[0].toUpperCase() + b.text.slice(1)), ...(missing.length ? [`These approvals are missing: ${list(missing)}.`] : []), ...(governed.check?.says ? [governed.check.says] : [])];
    return (
      <div className="as-body">
        <div className="as-main">
          <Panel title="What blocks this release">
            {stopping.length ? <ul className="as-list error">{stopping.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="ok">Nothing blocks it.</p>}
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
          {blockers.length ? <ul className="as-list error">{blockers.map((b) => <li key={b.kind}>{b.text[0].toUpperCase() + b.text.slice(1)}</li>)}</ul> : <p className="ok">Nothing blocks it.</p>}
          <p className="secondary as-gap" style={{ fontSize: 13 }}>
            Errors, uncommitted changes and an empty design always block a release. {strict ? 'This project also blocks it while an approval is missing.' : 'In this project a missing approval does not block it, but the release says for good which were missing.'}
            {strict && base.missingApprovals !== 'block' && ' The rule was eased, but that is not saved yet, so it still holds.'} The rule is set on <Go to="baselines">Baselines</Go>.
          </p>
        </Panel>
        <Panel title="Approvals" note={roles.length ? `${roles.length - lacking.length} of ${roles.length} given for this revision` : 'None asked for'}>
          {roles.length ? (
            <div className="scroll-x">
              <table className="t" aria-label="Approvals" style={{ minWidth: 520 }}>
                <thead><tr><th scope="col" style={{ width: '34%' }}>Approval</th><th scope="col">For this revision</th></tr></thead>
                <tbody>
                  {roles.map((role) => {
                    const s = states.get(role);
                    return (
                      <tr key={role}>
                        <th scope="row">{role}{!base.approvals.includes(role) && <div className="muted" style={{ fontWeight: 400 }}>Taken off the list, but that is not saved yet</div>}</th>
                        <td>
                          {s?.current ? <><span className="ok">Approved</span> by {s.current.name} {NOT_VERIFIED}, {localDay(s.current.date)}</> : <span className={strict ? 'error' : 'warn'}>Missing{strict ? ', blocks the release' : ', does not block'}</span>}
                          {s?.earlier.map((r) => <div key={r.checksum} className="muted">{r.name} {NOT_VERIFIED} approved {approvedRevision(base, r)}, {underOtherPolicy(base, r) ? 'under another release policy' : 'which is other content'}</div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p style={{ fontSize: 13 }}>This project asks for no approvals.</p>}
          {lacking.length > 0 && <p className="as-gap" style={{ fontSize: 13 }}>To record {list(lacking)}, open <Go to="baselines">Approvals on Baselines</Go>. This draft is kept, and a bar at the top leads back to it.</p>}
        </Panel>
      </div>
    </div>
  );
}
