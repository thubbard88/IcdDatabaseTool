import { useState } from 'react';
import type { GivenApproval, Governed } from '../../../core/model/governed';
import { candidateOf, type Candidate } from '../../../core/baselines';
import { localDay } from '../../../core/day';
import { ACCOUNT, approveBlocker, BEFORE, missingRoles, PROTECTION, revokeBlocker, selfApprovalText } from '../../../core/governed';
import { leaving } from '../../lib/openEdits';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { ActButton, ActForm, useActOff, useSaid } from './Act';

/** The approvals of a governed project, on Baselines and in Prepare a baseline release. They are for the committed design, whatever is in the working copy. */
export function Approvals({ g }: { g: Governed }) {
  const { project } = useProject();
  const off = useActOff();
  const [approving, setApproving] = useState<{ role: string; seen: Candidate }>();
  const [taking, setTaking] = useState<number>();
  const [say, said] = useSaid();
  const roles = g.rules.required;
  const open = (next: () => void) => leaving(() => { say(''); next(); });

  const counting = (a: GivenApproval) => (
    <div key={a.event}>
      <span className="ok">Approved</span> by {a.name} <span className="muted">{ACCOUNT}</span>, {localDay(a.date)}{' '}
      <ActButton why={off ?? revokeBlocker(g, a)} label={`Take back ${a.role} by ${a.name}`} expanded={taking === a.event} onClick={() => open(() => setTaking(taking === a.event ? undefined : a.event))}>Take back</ActButton>
      {taking !== undefined && taking === a.event && (
        <ActForm
          label={`Take back ${a.role}`} confirm="Take back" reason why={revokeBlocker(g, a)}
          act={(reason) => ({ act: { kind: 'revoke', event: a.event!, reason } })}
          onDone={() => { setTaking(undefined); say('Taken back.'); }} onCancel={() => setTaking(undefined)}
        />
      )}
    </div>
  );

  return (
    <Panel title="Approvals" note={`${roles.length - missingRoles(g).length} of ${roles.length} given for the design as it is committed`}>
      <div className="stack">
        <p className="secondary" style={{ fontSize: 13 }}>Any new commit, change to the accepted warnings or change to the rules cancels these approvals. {selfApprovalText(g.rules.selfApproval)}</p>
        <p className="secondary" style={{ fontSize: 13 }}>This project is governed: a release needs every approval. The project manager sets which ones. <Go to="baselines" param={PROTECTION}>Rules for approvals</Go></p>
        <ul className="governed-lines" aria-label="Approvals">
          {roles.map((role) => {
            const given = g.approvals.filter((a) => a.role === role && a.counts);
            const why = off ?? approveBlocker(g, project, role);
            return (
              <li key={role}>
                <div><strong>{role}</strong></div>
                {given.map(counting)}
                {!given.length && (
                  <div className="row">
                    <span className="warn">Missing, blocks the release</span>
                    <ActButton why={why} label={`Approve ${role}`} expanded={approving?.role === role} onClick={() => open(() => setApproving(approving?.role === role ? undefined : { role, seen: candidateOf(project) }))}>Approve</ActButton>
                  </div>
                )}
                {/* Given, taken back and given again says the same twice. */}
                {[...new Set(g.approvals.filter((a) => a.role === role && !a.counts).map((a) => (a.verified ? `${a.name} approved ${a.revision}. It no longer counts.` : `${a.name} ${BEFORE}`)))].map((x) => <div key={x} className="muted">{x}</div>)}
                {approving?.role === role && !given.length && (
                  <ActForm
                    label={`Approve ${role}`} confirm="Confirm approval" why={approveBlocker(g, project, role)}
                    act={() => {
                      const now = candidateOf(project);
                      if (now.revision !== approving.seen.revision || now.checksum !== approving.seen.checksum) {
                        setApproving({ role, seen: now });
                        return { error: `The committed design changed since you opened this (${approving.seen.revision} to ${now.revision}). Look at it, and confirm again.` };
                      }
                      return { act: { kind: 'approve', role } };
                    }}
                    onDone={() => { setApproving(undefined); say('Approved.'); }} onCancel={() => setApproving(undefined)}
                  >
                    <p>This approves {role} for revision <span className="mono">{approving.seen.revision}</span>, checksum <span className="mono">{approving.seen.checksum.slice(0, 12)}</span>, as it is committed. It takes effect at once. Changes that are not committed are no part of it.</p>
                  </ActForm>
                )}
              </li>
            );
          })}
        </ul>
        {said}
      </div>
    </Panel>
  );
}
