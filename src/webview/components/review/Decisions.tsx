import { signedBy, type Sorted } from '../../lib/dispositions';
import { Panel } from '../ui';

/** Warnings someone accepted: those that still apply, and those whose warning has since gone. Reopened ones are in the open list. */
export function Decisions({ sorted, onWithdraw }: { sorted: Sorted; onWithdraw: (finding: string) => void }) {
  const { accepted, resolved } = sorted;
  return (
    <>
      <Panel title="Accepted with a reason" note={accepted.length ? `${accepted.length} accepted` : undefined}>
        {accepted.length === 0
          ? <p className="muted" style={{ fontSize: 13 }}>None. An accepted warning keeps its reason, who accepted it and when, and is listed in the release. It reopens if what it was based on changes.</p>
          : (
            <ul className="review-decisions" aria-label="Accepted warnings">
              {accepted.map(({ finding, decision }) => (
                <li key={finding.id}>
                  <div><strong>{finding.item}</strong>: {finding.text}<div className="muted">{decision.reason} ({signedBy(decision)})</div></div>
                  <button type="button" className="btn" aria-label={`Withdraw the decision on ${finding.item}`} onClick={() => onWithdraw(finding.id)}>Withdraw</button>
                </li>
              ))}
            </ul>
          )}
      </Panel>
      {resolved.length > 0 && (
        <Panel title="Accepted before, now resolved" note={`${resolved.length} resolved`}>
          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>The checks no longer find these. A decision applies again only if the same warning comes back on the same evidence.</p>
          <ul className="review-decisions" aria-label="Resolved warnings">
            {resolved.map((d) => (
              <li key={d.finding}>
                <div><strong>{d.item}</strong>: {d.text}<div className="muted">{d.reason} ({signedBy(d)})</div></div>
                <button type="button" className="btn" aria-label={`Remove the decision on ${d.item}`} onClick={() => onWithdraw(d.finding)}>Remove</button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
