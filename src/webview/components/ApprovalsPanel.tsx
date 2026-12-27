import { useEffect, useMemo, useRef, useState } from 'react';
import { approvalBlocker, approvalStates, approve, approvedRevision, askFor, NOT_VERIFIED, removeApproval, roleProblem, stopAsking, underOtherPolicy } from '../../core/approvals';
import { candidateOf, type Candidate } from '../../core/baselines';
import { checkedHistory } from '../../core/checks';
import { Go } from '../lib/router';
import { cleanName, standingOf } from '../../core/people';
import { leaving } from '../lib/openEdits';
import { useProject } from '../model/store';
import type { ApprovalRecord, Project } from '../../core/model/types';
import { ReleaseRule } from './ReleaseRule';
import { Approvals } from './governed/Approvals';
import { GovernedPolicy } from './governed/Policy';
import { useSaid } from './governed/Act';
import { SecondCheck } from './governed/SecondCheck';
import type { Target } from '../../core/places';
import { useArrival } from './useArrival';
import { Panel } from './ui';
import './narrowRows.css';
import { useChanged, useUnapplied } from './Unapplied';
import { localDay } from '../../core/day';
import { Releasing, useNoRelease } from './readOnly/Editing';

const small = { minHeight: 28, padding: '2px 10px' } as const;
/** Who put the record in, where that was someone else than who approved. */
const recordedBy = (saved: Project, r: ApprovalRecord) => {
  const by = standingOf(saved, saved, ['approvalRecords', `${r.role}|${r.checksum}`]).mark?.by;
  return by && by !== r.name ? ` (recorded by ${by})` : '';
};
const givenBy = (p: Project, saved: Project, r: ApprovalRecord) => <>{r.name ? <>{r.name} <span className="muted">{NOT_VERIFIED}</span></> : 'Not recorded'}{recordedBy(saved, r)}, {localDay(r.date)}, for {approvedRevision(p, r)} <span className="mono muted">{r.checksum.slice(0, 12)}</span></>;

/** Who has approved the design as it is now, and who approved something it no longer is. */
export function ApprovalsPanel({ target }: { target?: Target }) {
  const { governed } = useProject().source;
  if (!governed) return <RecordedApprovals target={target} />;
  // In a governed project the policy is a rule of the server, so it is changed there and at once.
  return <><GovernedPolicy g={governed} target={target} /><SecondCheck g={governed} /><Approvals g={governed} /></>;
}

function RecordedApprovals({ target }: { target?: Target }) {
  const ask = useArrival<HTMLInputElement>(target, target?.show === 'approvals');
  const { project, saved, update, source } = useProject();
  const held = useNoRelease();
  const states = useMemo(() => approvalStates(project), [project]);
  const blocker = useMemo(() => approvalBlocker(project), [project]);
  const doubt = useMemo(() => checkedHistory(project).length > 0, [project]);
  const [open, setOpen] = useState<{ role: string; seen: Candidate }>();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [role, setRole] = useState('');
  const [roleError, setRoleError] = useState('');
  useUnapplied('approval', `Record ${open?.role}`, useChanged(open && name, open?.role));
  useUnapplied('approvalRole', 'Approvals', role !== '');
  const [say, line] = useSaid();
  // What was said is about the list as it was then. After Undo, or an edit from elsewhere, it goes.
  const mine = useRef(false);
  useEffect(() => { if (!mine.current) say(''); mine.current = false; }, [project.approvalRecords, project.approvals]);
  const did = (change: (p: Project) => Project, text: string) => { mine.current = true; update(change); say(text); };
  const asked = states.filter((s) => s.asked);
  const given = asked.filter((s) => s.current).length;

  const start = (r: string) => {
    setOpen({ role: r, seen: candidateOf(project) });
    // Proposed, not fixed: people also record an approval that somebody else gave.
    setName(source.user ?? '');
    setProblem('');
  };
  const record = () => {
    const result = approve(project, open!.seen, open!.role, cleanName(name), new Date().toISOString());
    if (result.error) return setProblem(result.error);
    did((p) => approve(p, open!.seen, open!.role, cleanName(name), new Date().toISOString()).project, `Recorded: ${open!.role}, by ${cleanName(name)}.`);
    setOpen(undefined);
  };

  return (
    <Releasing>
    <Panel title="Approvals" note={asked.length ? `${given} of ${asked.length} given for the design as it is now` : 'None asked for'}>
      <div className="stack">
        <p className="secondary" style={{ fontSize: 13 }}>
          This is a record in a shared file, not a signature: anyone who can edit the files can add or change one. The name is the one that was typed, and nobody checked who typed it. Each is for one exact content of the design, and stops counting when that changes.
        </p>
        {held && <p className="warn" style={{ fontSize: 13 }}>{held}</p>}
        <ReleaseRule target={target} />
        {blocker && asked.length > 0 && <p id="approval-blocker" className="warn" style={{ fontSize: 13 }}>{blocker}</p>}
        {line}
        {states.length > 0 && (
          <div className="nr">
            <table className="t" role="table">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader" style={{ width: '30%' }}>Approval</th><th scope="col" role="columnheader">State</th><th scope="col" role="columnheader" style={{ width: '26%' }}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody role="rowgroup">
                {states.map((s) => (
                  <tr role="row" key={s.role}>
                    <th scope="row" role="rowheader">{s.role}{!s.asked && <div className="muted" style={{ fontWeight: 400 }}>No longer asked for</div>}</th>
                    <td role="cell">
                      {s.current
                        ? <><span className="ok">Approved</span> by {givenBy(project, saved, s.current)}</>
                        : <span className="warn">Not approved for the design as it is now</span>}
                      {s.earlier.map((r) => (
                        <div key={r.checksum} className="muted" style={{ marginTop: 6 }}>
                          No longer counts, because {underOtherPolicy(project, r) ? 'the release policy is another one now' : 'the design has changed since'}: {givenBy(project, saved, r)}{' '}
                          <button type="button" className="btn" style={small} aria-label={`Remove the record of ${s.role} for ${r.revision}`} onClick={() => did((p) => removeApproval(p, r), `Removed the record of ${s.role} for ${r.revision}.`)}>Remove</button>
                        </div>
                      ))}
                    </td>
                    <td role="cell">
                      <div className="row">
                        {s.current
                          ? <button type="button" className="btn" style={small} aria-label={`Withdraw ${s.role}`} onClick={() => did((p) => removeApproval(p, s.current!), `Withdrawn: ${s.role}.`)}>Withdraw</button>
                          : s.asked && <button type="button" className="btn" style={small} disabled={!!blocker} aria-describedby={blocker ? 'approval-blocker' : undefined} aria-label={`Record ${s.role}`} aria-expanded={open?.role === s.role} onClick={() => leaving(() => (open?.role === s.role ? setOpen(undefined) : start(s.role)), 'approval')}>Record</button>}
                        {s.asked && !s.current && <button type="button" className="btn" style={small} aria-label={`Stop asking for ${s.role}`} onClick={() => { did((p) => stopAsking(p, s.role), `${s.role} is not asked for any more.`); if (open?.role === s.role) setOpen(undefined); }}>Stop asking</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {open && (
          <form
            className="callout stack" aria-label={`Record ${open.role}`}
            onSubmit={(e) => { e.preventDefault(); record(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(undefined); }}
          >
            <p>{open.role}, for revision <span className="mono">{open.seen.revision}</span>, checksum <span className="mono">{open.seen.checksum.slice(0, 12)}</span>. Record it only when this person has approved exactly this.</p>
            {doubt && <p className="warn">The history does not fully explain this design, so the revision may not describe it. The approval is for the content with this checksum. See <Go to="checks">Checks</Go>.</p>}
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="field"><span>Approved by</span><input type="text" autoFocus autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setProblem(''); }} /></label>
              <button type="submit" className="btn primary">Record approval</button>
              <button type="button" className="btn" onClick={() => setOpen(undefined)}>Cancel</button>
            </div>
            {problem && <p className="error" role="alert">{problem}</p>}
          </form>
        )}
        <form
          className="row" aria-label="Ask for another approval" style={{ alignItems: 'flex-end' }}
          onSubmit={(e) => {
            e.preventDefault();
            const bad = roleProblem(project, role);
            setRoleError(bad ?? '');
            if (bad) return;
            update((p) => askFor(p, role));
            setRole('');
          }}
        >
          <label className="field"><span>Ask for another approval</span><input ref={ask} type="text" autoComplete="off" placeholder="Safety approval" value={role} onChange={(e) => { setRole(e.target.value); setRoleError(''); }} /></label>
          <button type="submit" className="btn">Add</button>
          {roleError && <span className="error" role="alert">{roleError}</span>}
        </form>
      </div>
    </Panel>
    </Releasing>
  );
}
