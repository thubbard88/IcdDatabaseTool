import { useEffect, useMemo, useRef } from 'react';
import { projectWith } from '../../../core/editRecords';
import { shareHardware, type Sharing } from '../../../core/instances/shareHardware';
import { trialIds } from '../../../core/instances/sharedEdit';
import { list, plural } from '../../../core/routing';
import type { InstanceView } from '../../lib/instances/view';
import { useOutcome } from '../../model/analysis';
import { Findings } from '../instances/Findings';
import { Problems } from '../instances/Revisions';
import { Editing } from '../readOnly/Editing';

/** What sharing does to each LRU, before it is applied. */
export function ShareResult({ view, x, failed, onApply, onBack }: { view: InstanceView; x: Sharing; failed: string[]; onApply: () => void; onBack: () => void }) {
  const { design: d, project } = view;
  const trial = useMemo(() => shareHardware(d, x, trialIds()), [d, x]);
  const next = useMemo(() => projectWith(project, trial.design), [project, trial]);
  const outcome = useOutcome(project, next);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); head.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const { review } = trial;
  const touched = review?.lrus.filter((y) => y.changes.length || y.keeps.length) ?? [];
  const same = review?.lrus.filter((y) => !touched.includes(y)) ?? [];
  return (
    <section className="stack" aria-label="The result">
      <h4 ref={head} tabIndex={-1}>The result</h4>
      <Problems title="This cannot be done" problems={trial.problems} />
      {review && <>
        {touched.map((y) => (
          <section key={y.device} aria-label={y.name} className="inst-each">
            <h4>{y.name}</h4>
            {y.changes.length > 0 && <><p className="warn">Changes: {y.changes.length}</p><ul className="edit-list">{y.changes.map((t) => <li key={t}>{t}</li>)}</ul></>}
            {y.keeps.length > 0 && <><p>Keeps its own: {y.keeps.length}</p><ul className="edit-list">{y.keeps.map((t) => <li key={t}>{t}</li>)}</ul></>}
          </section>
        ))}
        {same.length > 0 && <p><strong>{list(same.map((y) => y.name))}:</strong> every value stays as it is.</p>}
        {review.parts.length > 0 && <p>New in the description: {list(review.parts.map((p) => p.name))}.</p>}
        {review.each.length > 0 && <details className="hw-more"><summary>Not said by the description, so it stays with each LRU: {review.each.length}</summary><ul className="edit-list">{review.each.map((t) => <li key={t}>{t}</li>)}</ul></details>}
        {review.says.map((t) => <p key={t}>{t}</p>)}
        <Findings of={outcome} />
      </>}
      <Problems title="Nothing was changed" problems={failed} />
      <div className="as-bar">
        <Editing><button type="button" className="btn primary" disabled={!review || outcome.state === 'pending'} onClick={onApply}>Share for {plural(x.devices.length, 'LRU')}</button></Editing>
        <button type="button" className="btn" onClick={onBack}>Back to the answers</button>
      </div>
    </section>
  );
}
