import { useMemo } from 'react';
import { delaySteps } from '../../../core/delayModel';
import { signedFigure } from '../../../core/delayView';
import type { DesignImpact, PathChange } from '../../../core/designImpact';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { outcomeTone } from '../../../core/timing';
import { governs, sideOf } from '../../../core/timingCandidate';
import { refKey, type PathRef } from '../../../core/timingSelection';
import type { Project } from '../../../core/model/types';
import { ErrorCell } from '../DelayTable';
import { CompareTable, total } from '../timing/CompareTable';
import { DelayBars } from '../timing/DelayBars';
import { Status } from '../timing/Status';
import { Steps } from '../timing/Steps';
import { Panel } from '../ui';
import '../timing/timing.css';

/** Two designs side by side: the load of each bus, every path that is touched, and one path term by term. It says nothing about how the change is made. */

const margin = (r: ReceiverDelay | undefined) => (!r ? '' : r.limitMs === undefined ? 'No limit set' : r.marginMs !== undefined ? `${signedFigure(r.marginMs)} ms` : r.knownMarginMs !== undefined ? `At most ${signedFigure(r.knownMarginMs)} ms` : 'No finite margin');

export function LoadsPanel({ impact }: { impact: DesignImpact }) {
  const text = (l: DesignImpact['loads'][number]['before']) => (l.unassessed ? 'Not assessed' : `${l.pct.toFixed(2)}%`);
  return (
    <Panel title="Bus load" note="All traffic on each bus concerned">
      {!impact.loads.length ? <p style={{ fontSize: 13 }}>No frame changes, so every bus carries what it did.</p> : (
        <div className="scroll-x">
          <table className="t" aria-label="Bus load">
            <thead><tr><th scope="col">Bus</th><th scope="col">Now</th><th scope="col">Proposed</th><th scope="col">Limit</th></tr></thead>
            <tbody>
              {impact.loads.map(({ bus, before, after }) => (
                <tr key={bus.name}>
                  <th scope="row">{bus.name}</th><td>{text(before)}</td>
                  <td><span className={after.over ? 'error' : undefined}>{text(after)}{after.over ? ', over' : ''}</span>{after.understated && <div className="warn">Understated: {after.understated}</div>}</td>
                  <td>{bus.loadLimitPct === undefined ? <span className="warn">Not set, judged at 100% only</span> : `${bus.loadLimitPct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function PathsPanel({ impact, selected, onSelect }: { impact: DesignImpact; selected?: string; /** Without it there is nothing to break down. */ onSelect?: (ref: PathRef) => void }) {
  const cell = (r: ReceiverDelay | undefined) => (r ? <>{total(r)}<div className={outcomeTone(r)}>{margin(r)}</div><Status outcome={r} /></> : 'Not worked out');
  const error = (r: ReceiverDelay | undefined) => (r ? <ErrorCell row={r} which="worst" /> : '');
  return (
    <Panel title="Receivers" note="Slowest delay, margin and largest value error">
      <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Receivers compared">
        <table className="t" style={{ minWidth: 720 }}>
          <thead><tr><th scope="col">Path</th><th scope="col">Now</th><th scope="col">Proposed</th><th scope="col">Value error now</th><th scope="col">Value error proposed</th><th scope="col">Largest part of the delay</th></tr></thead>
          <tbody>
            {impact.paths.map((x) => {
              const on = refKey(x.ref) === selected;
              return (
                <tr key={refKey(x.ref)} className={on ? 'selected' : undefined}>
                  <th scope="row">{x.label}{onSelect && <div><button type="button" className="sig-link" aria-pressed={on} aria-label={`Break down ${x.label}`} onClick={() => onSelect(x.ref)}>{on ? 'Broken down below' : 'Break down'}</button></div>}</th>
                  <td>{cell(x.before)}</td><td>{cell(x.after)}</td><td>{error(x.before)}</td><td>{error(x.after)}</td><td>{x.after && governs(x.after)}</td>
                </tr>
              );
            })}
            {!impact.paths.length && <tr><td colSpan={6} className="muted">No delay is worked out for any receiver, so there is nothing to compare.</td></tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** One receiver, with the bar and the table of the Rate optimization tab. */
export function BreakdownPanel({ base, next, impact, path }: { base: Project; next: Project; impact: DesignImpact; path: PathChange }) {
  const { before, after } = path;
  const cmp = useMemo(() => ({ current: sideOf(base, path.ref), candidate: sideOf(next, path.ref, impact.after) }), [base, next, impact, path.ref]);
  if (!before || !after || !cmp.current || !cmp.candidate) return null;
  return (
    <Panel title={path.label} note="Slowest case, term by term">
      <div className="tl-lab">
        <DelayBars rows={[{ label: `Now, frame at ${before.path.frame.rateHz} Hz`, result: before }, { label: `Proposed, frame at ${after.path.frame.rateHz} Hz`, result: after }]} />
        <CompareTable cmp={{ current: cmp.current, candidate: cmp.candidate }} />
        <details className="tl-more"><summary>How the proposed delay adds up</summary><Steps title="End-to-end delay, slowest" steps={delaySteps(after)} /></details>
      </div>
    </Panel>
  );
}
