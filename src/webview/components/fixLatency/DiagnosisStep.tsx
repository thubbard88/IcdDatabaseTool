import { useMemo, useState } from 'react';
import type { DelayPart } from '../../../core/delayModel';
import { contributors, decides, diagnose, newFix, standing } from '../../lib/fixLatency';
import { releasedNote } from '../../../core/frameReach';
import { fixGuide } from '../../lib/fixLatencySession';
import { Go } from '../../lib/router';
import { deliveriesOf } from '../../../core/shared';
import { refKey } from '../../../core/timingSelection';
import { unresolvedOf } from '../../../core/unresolved';
import { Pick } from '../guided/fields';
import { BudgetTab } from '../timing/BudgetTab';
import { Status } from '../timing/Status';
import '../timing/timing.css';
import { Panel } from '../ui';
import type { StepProps } from './FixLatency';
import { NextDelivery } from './NextDelivery';

/** Deliveries offered in the list. Health has the rest. */
const SHOWN = 200;

export function DiagnosisStep({ base, draft: d, edit, problems }: StepProps) {
  const [terms, setTerms] = useState<ReadonlySet<DelayPart>>(new Set());
  const { origin } = fixGuide.use()!;
  const x = useMemo(() => d.ref && diagnose(base, d.ref), [base, d.ref]);
  const open = useMemo(() => unresolvedOf(deliveriesOf(base)).refs, [base]);
  const own = d.ref && refKey(d.ref);
  const r = x?.result;
  const released = d.ref && releasedNote(base, d.ref.frame);
  const parts = r && contributors(r);
  const settled = !!x && !x.missing.length && !(r && (r.late || r.status === 'overloaded'));
  return (
    // A link to a setting leaves the draft open, so that the way back to it is shown there.
    <div className="as-body" onClickCapture={(e) => { if ((e.target as HTMLElement).closest('a[href]')) edit((q) => ({ ...q, away: true })); }}>
      <Panel title={x?.label ?? 'Delivery'} actions={r && <Status outcome={r} />}>
        <div className="as-form">
          <Pick wide field="ref" label="Delivery" value={own ?? ''} problems={problems} onChange={(key) => { const ref = open.find((o) => refKey(o.ref) === key)?.ref; if (ref) edit(() => newFix(base, { ref })); }}>
            {!own && <option value="">Choose one that is late or cannot be judged</option>}
            {own && !open.some((o) => refKey(o.ref) === own) && <option value={own}>{x!.label}</option>}
            {open.slice(0, SHOWN).map((o) => <option key={refKey(o.ref)} value={refKey(o.ref)}>{o.name} to {o.ref.receiver} on {o.bus}, {o.message}: {o.state}</option>)}
          </Pick>
        </div>
        {open.length > SHOWN && <p className="as-hint as-gap">The first {SHOWN} of {open.length} are listed. Start from Health for any other.</p>}
        {x?.problem && <p className="warn as-gap">{x.problem}</p>}
        {r && !x?.problem && <p className="as-gap">{standing(r)}</p>}
        {released && <p className="as-gap" style={{ fontSize: 13 }}>{released}</p>}
        {x && x.missing.length > 0 && (
          <div className="callout warn as-gap">
            <strong>Something is missing or cannot be right</strong>
            <ul className="as-list">{x.missing.map((m) => <li key={m.text}>{m.text} {m.edit && <Go to={m.edit.to} param={m.edit.param} target={m.edit.target}>{m.edit.label}</Go>}</li>)}</ul>
            <p className="as-hint">The draft is kept. Use Back to the draft there to come back to this path.</p>
          </div>
        )}
        {parts && parts.length > 0 && (
          <div className="as-gap">
            <h3>What takes the most</h3>
            <ol className="as-list">{parts.map((c) => <li key={c.part}>{c.label}: {c.ms.toFixed(2)} ms, {(c.share * 100).toFixed(0)}%{r.missing.length ? ' of what is known' : ''}</li>)}</ol>
            <p className="as-hint">Decided by: {decides(r)}. Each term below opens to where its figures are set.</p>
          </div>
        )}
        {(settled || !!x?.problem || !x) && <div className="row as-gap"><NextDelivery project={base} after={d.ref} origin={origin} /></div>}
      </Panel>
      {r && <BudgetTab result={r} terms={terms} onTerms={setTerms} trying={false} onRates={() => {}} />}
    </div>
  );
}
