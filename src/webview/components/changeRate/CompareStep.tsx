import { delayWords, type RateDraft, type RateReview, type StepId } from '../../lib/changeRate';
import { refKey } from '../../../core/timingSelection';
import type { Project } from '../../../core/model/types';
import { Panel } from '../ui';
import { BreakdownPanel, LoadsPanel, PathsPanel } from './DesignComparison';

export function CompareStep({ base, draft: d, edit, review: r, go }: { base: Project; draft: RateDraft; edit: (change: (d: RateDraft) => RateDraft) => void; review: RateReview; go: (to: StepId) => void }) {
  const { impact } = r;
  const { blocking, paths } = impact;
  const words = delayWords(impact, d);
  const path = paths.find((x) => d.ref && refKey(x.ref) === refKey(d.ref)) ?? paths.find((x) => x.ref.signal === d.signalId) ?? paths[0];
  const added = r.added.filter((x) => x.finding.level !== 'Info');
  return (
    <div className="as-body">
      <div className="as-main">
        {blocking.length > 0 && (
          <div className="callout error" role="status">
            <strong>This schedule cannot be used</strong>
            <ul className="as-list">{blocking.map((x) => <li key={x}>{x}</li>)}</ul>
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => go(2)}>Change the frames</button>
          </div>
        )}
        <Panel title="What it does">
          <ul className="as-list">
            {!impact.loads.length && <li>No frame changes. Only the rate that the signal needs does, so every delay and load stays as it is.</li>}
            {words.map((x) => <li key={x}>{x}</li>)}
          </ul>
          {added.length > 0 && <div className="as-gap"><h3 className="error">New findings</h3><ul className="as-list">{added.map(({ finding: f }) => <li key={f.id}>{f.level}: {f.item}. {f.text}</li>)}</ul></div>}
          {r.resolved.length > 0 && <div className="as-gap"><h3>Resolved</h3><ul className="as-list">{r.resolved.map((f) => <li key={f.id}>{f.item}: {f.text}</li>)}</ul></div>}
          {impact.cautions.length > 0 && <div className="as-gap"><h3 className="warn">To weigh</h3><ul className="as-list">{impact.cautions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
        </Panel>
        <LoadsPanel impact={impact} />
        <PathsPanel impact={impact} selected={path && refKey(path.ref)} onSelect={(ref) => edit((x) => ({ ...x, ref }))} />
        {path && <BreakdownPanel base={base} next={r.next} impact={impact} path={path} />}
      </div>
    </div>
  );
}
