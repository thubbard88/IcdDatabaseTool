import { signedBy, type Sorted } from '../../../core/dispositions';
import { Panel } from '../ui';
import { Withdraw } from '../governed/Withdraw';

/** Warnings someone accepted: those that still apply, and those whose warning has since gone. Reopened ones are in the open list. */
export function Decisions({ sorted, onWithdraw, onTaken }: { sorted: Sorted; onWithdraw: (finding: string) => void; onTaken: (finding: string) => void }) {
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
                  <Withdraw finding={finding.id} item={finding.item} text="Withdraw" label={`Withdraw the decision on ${finding.item}`} onLocal={onWithdraw} onTaken={onTaken} />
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
                <Withdraw finding={d.finding} item={d.item} text="Remove" label={`Remove the decision on ${d.item}`} onLocal={onWithdraw} onTaken={onTaken} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
