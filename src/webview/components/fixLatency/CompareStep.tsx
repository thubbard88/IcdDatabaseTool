import type { FixDraft, FixReview, StepId } from '../../lib/fixLatency';
import { refKey } from '../../../core/timingSelection';
import type { Project } from '../../../core/model/types';
import { BreakdownPanel, LoadsPanel, PathsPanel } from '../changeRate/DesignComparison';
import { Panel } from '../ui';

export function CompareStep({ base, draft: d, edit, review: r, go }: { base: Project; draft: FixDraft; edit: (change: (d: FixDraft) => FixDraft) => void; review: FixReview; go: (to: StepId) => void }) {
  const { impact } = r;
  const want = d.shown ?? d.ref;
  const path = impact.paths.find((x) => want && refKey(x.ref) === refKey(want)) ?? impact.paths[0];
  return (
    <div className="as-body">
      <div className="as-main">
        {impact.blocking.length > 0 && (
          <div className="callout error" role="status">
            <strong>This correction cannot be used</strong>
            <ul className="as-list">{impact.blocking.map((x) => <li key={x}>{x}</li>)}</ul>
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => go(2)}>Choose another correction</button>
          </div>
        )}
        <Panel title="What it does">
          <ul className="as-list">{r.words.map((x) => <li key={x}>{x}</li>)}</ul>
          <Outcomes review={r} />
          {impact.cautions.length > 0 && <div className="as-gap"><h3 className="warn">To weigh</h3><ul className="as-list">{impact.cautions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
        </Panel>
        <LoadsPanel impact={impact} />
        <PathsPanel impact={impact} selected={path && refKey(path.ref)} onSelect={(shown) => edit((x) => ({ ...x, shown }))} />
        {path && <BreakdownPanel base={base} next={r.next} impact={impact} path={path} />}
      </div>
    </div>
  );
}

/** Other deliveries that are late afterwards: those this makes late first, then those it leaves late. */
export function Outcomes({ review: r }: { review: FixReview }) {
  return (
    <>
      {r.regressions.length > 0 && <div className="as-gap"><h3 className="error">Would become late</h3><ul className="as-list">{r.regressions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {r.remaining.length > 0 && <div className="as-gap"><h3 className="error">Late now, and still late</h3><ul className="as-list">{r.remaining.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {!r.regressions.length && !r.remaining.length && <p className="as-hint as-gap">No other delivery it touches is late afterwards.</p>}
    </>
  );
}
