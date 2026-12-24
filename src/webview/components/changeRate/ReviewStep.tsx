import type { RateReview, StepId } from '../../lib/changeRate';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Panel } from '../ui';

export function ReviewStep({ review: r, accepted, onAccept, onStep }: { review: RateReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
  return (
    <div className="as-body two">
      <div className="as-main">
        <Panel title="Records that change">
          <div className="scroll-x">
            <table className="t" aria-label="Records that change">
              <thead><tr><th scope="col">Record</th><th scope="col">Value</th><th scope="col">Now</th><th scope="col">Proposed</th></tr></thead>
              <tbody>{r.changes.map((c) => <tr key={c.record + c.field}><th scope="row">{c.record}</th><td>{c.field}</td><td>{c.before}</td><td>{c.after}</td></tr>)}</tbody>
            </table>
          </div>
          {r.shared.map((x) => <p key={x} className="as-gap" style={{ fontSize: 13 }}>Changes for everyone who sends {x}.</p>)}
          <p className="as-hint as-gap">{r.impact.loads.length ? 'Every other frame keeps its rate.' : 'No frame is changed.'} How receivers read is not changed.</p>
        </Panel>
        {r.newId && (
          <Panel title={`The signal is replaced by ${r.newId}`} note="Its definition is fixed, so it cannot change in place">
            <p style={{ fontSize: 13 }}>Messages, layouts and software mappings follow the new signal. The old one stays in the catalogue as retired.</p>
            {r.attention.length > 0 && <div className="as-gap"><h3 className="warn">Needs attention afterwards</h3><ul className="as-list">{r.attention.map((x) => <li key={x}>{x}</li>)}</ul></div>}
          </Panel>
        )}
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel items={r.items} />
        <OneEdit />
      </aside>
    </div>
  );
}
