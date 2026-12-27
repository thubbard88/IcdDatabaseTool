import { Fragment } from 'react';
import { TERMS, type DelayPart } from '../../../core/delayModel';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { budgetOf, missingInputs, sumText, type BudgetInput } from '../../../core/latencyBudget';
import { wayToLimit } from '../../../core/provable';
import { Go } from '../../lib/router';
import { useProject } from '../../model/store';
import { Panel } from '../ui';
import { exactMargin, part, total } from './CompareTable';
import { DelayBars } from './DelayBars';
import { useReviewTarget } from './useReviewTarget';
import { WayNote } from './WayNote';

/** What each term takes of the end-to-end limit, as designed. Every term opens to where its figure comes from. */
export function BudgetTab({ result: r, terms, onTerms, trying, onRates }: { result: ReceiverDelay; terms: ReadonlySet<DelayPart>; onTerms: (terms: ReadonlySet<DelayPart>) => void; /** Other values are being tried in Rate optimization. */ trying: boolean; onRates: () => void }) {
  const { project } = useProject();
  const review = useReviewTarget();
  const budget = budgetOf(project, r);
  const missing = missingInputs(budget);
  const { bound } = r.path;
  const toggle = (key: DelayPart) => {
    const next = new Set(terms);
    if (!next.delete(key)) next.add(key);
    onTerms(next);
  };
  const edit = (i: BudgetInput, label = i.edit.label) => <Go to={i.edit.to} param={i.edit.param} target={{ ...i.edit.target, ...review }}>{label}</Go>;

  return (
    <Panel title="End-to-end delay" note={r.limitMs === undefined ? 'No end-to-end limit' : `End-to-end limit ${r.limitMs} ms`}>
      <div className="tl-lab">
        {trying && <p className="callout tl-note">Other rates are being tried. This tab shows the design as it is. <button type="button" className="btn" onClick={onRates}>Compare in Rate optimization</button></p>}
        {missing.length > 0 && (
          <div className="callout warn tl-note" data-place="missing">
            <strong>Not complete.</strong> The total leaves out what is not known:
            <ul className="tl-list">{missing.map((i) => <li key={i.label}>{i.label}: {i.none}. {edit(i)}</li>)}</ul>
          </div>
        )}
        <DelayBars rows={[{ label: 'Current design', result: r }]} />
        <div className="scroll-x tl-scroll" tabIndex={0} role="region" aria-label="Latency budget">
          <table className="t tl-compare">
            <caption className="sr-only">What each term adds to the slowest delay, in ms</caption>
            <thead><tr><th scope="col">Contribution</th><th scope="col">Slowest</th><th scope="col">Source</th></tr></thead>
            <tbody>
              {budget.map((c) => {
                const open = terms.has(c.part);
                return (
                  <Fragment key={c.part}>
                    <tr>
                      <th scope="row"><button type="button" className="dl-toggle" aria-expanded={open} onClick={() => toggle(c.part)}><span aria-hidden="true">{open ? '▾' : '▸'}</span><span>{c.label}</span></button></th>
                      <td>{part(r, c.part)}</td>
                      <td>{c.source}</td>
                    </tr>
                    {open && (
                      <tr data-place={`term|${c.part}`}>
                        <td colSpan={3} className="dl-open">
                          <dl className="tl-term">
                            <div><dt>Equation</dt><dd className="mono">{c.equation}</dd></div>
                            <div><dt>With its numbers</dt><dd className="mono">{c.worked}</dd></div>
                            {!('none' in c.value) && c.part !== 'frame' && <div><dt>Nominal</dt><dd className="mono">{c.value.atLeast ? 'at least ' : ''}{c.value.nominal.toFixed(2)} ms</dd></div>}
                            {c.inputs.map((i) => <div key={i.label}><dt>{i.label}</dt><dd>{i.value === undefined ? <span className="warn">{i.none}</span> : <span className="mono">{i.value}</span>} <span className="muted">{i.source}</span> {edit(i)}</dd></div>)}
                            <div><dt>Assumption</dt><dd>{c.assumption}</dd></div>
                          </dl>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tbody>
              <tr className="total"><th scope="row">Slowest modelled delay</th><td>{total(r)}</td><td>Sum of the terms</td></tr>
              {r.limitMs === undefined
                ? <tr data-place="limit"><th scope="row">End-to-end limit</th><td className="muted">Not set</td><td><Go to="signals" param={r.path.signal.id} target={review}>Edit {r.path.signal.name}</Go></td></tr>
                : (
                  <>
                    <tr data-place="limit"><th scope="row">End-to-end limit</th><td>{r.limitMs.toFixed(2)} ms</td><td>Signal specification. <Go to="signals" param={r.path.signal.id} target={review}>Edit {r.path.signal.name}</Go></td></tr>
                    <tr className="total"><th scope="row">{TERMS.margin.label}</th><td>{exactMargin(r)}</td><td>Limit − slowest delay</td></tr>
                  </>
                )}
            </tbody>
          </table>
        </div>
        <p className="tl-note mono">{sumText(r)}</p>
        <p className="tl-note secondary">
          {r.byEstimate ? `The time on the bus is an estimate. ${bound.status === 'unknown' && wayToLimit(project, r)?.place ? `${bound.reason} ` : ''}So the delay is an estimate too. ` : r.busMs ? 'The time on the bus is a proven bound, without bus errors. ' : ''}
          Processing inside {r.receiver} is not included.
        </p>
        {r.byEstimate && <p className="tl-note"><WayNote result={r} /></p>}
      </div>
    </Panel>
  );
}
