import { standing, type FixReview, type StepId } from '../../lib/fixLatency';
import { list } from '../../lib/routing';
import { EditsPanel, FindingsPanel, OneEdit } from '../guided/ReviewParts';
import { Panel } from '../ui';
import { Outcomes } from './CompareStep';

export function ReviewStep({ review: r, accepted, onAccept, onStep }: { review: FixReview; accepted?: string; onAccept: (evidence: string | undefined) => void; onStep: (s: StepId) => void }) {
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
          <p className="as-hint as-gap">No end-to-end limit and no specified delay is changed.{r.sharing.length > 0 && ` How the receiver reads applies to everything it receives: ${list(r.sharing)}.`}</p>
        </Panel>
        <Panel title="This delivery afterwards"><p>{standing(r.after)}</p><Outcomes review={r} /></Panel>
        <FindingsPanel review={r} accepted={accepted} onAccept={onAccept} onStep={onStep} />
      </div>
      <aside className="as-side" aria-label="About the change">
        <EditsPanel items={r.items} />
        <OneEdit />
      </aside>
    </div>
  );
}
