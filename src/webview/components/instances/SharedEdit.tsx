import { useEffect, useMemo, useRef, useState } from 'react';
import type { InstanceFinding } from '../../lib/instances/findings';
import { sharedPreview, trialIds } from '../../lib/instances/sharedEdit';
import type { Edited, InstanceDesign, NewId } from '../../lib/instances/types';
import { definitionRevision, deviceName, interfaceRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { list, plural } from '../../lib/routing';
import { Problems } from './Revisions';
import './instances.css';

/** More rows than this scroll within the preview, so that Apply stays in reach. */
const FINDINGS_SHOWN = 20;

/**
 * What an edit of a shared revision would do, before it is applied: how much it reaches, each transmission with the
 * load of its bus, and the findings that come or go. Applying it is one edit, which one Undo takes back.
 */
export function SharedEdit({ view, revisionId, edit, onApplied, onCancel }: {
  view: InstanceView;
  /** The revision that is edited, of a definition or an interface. */
  revisionId: string;
  edit: (d: InstanceDesign, newId: NewId) => Edited;
  onApplied: (done: Edited) => void;
  onCancel: () => void;
}) {
  const d = view.design;
  const tried = useMemo(() => edit(d, trialIds()), [d, edit]);
  const p = useMemo(() => (tried.problems.length ? undefined : sharedPreview(d, tried.design, revisionId)), [d, tried, revisionId]);
  const [failed, setFailed] = useState<string[]>([]);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); head.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const r = definitionRevision(d, revisionId) ?? interfaceRevision(d, revisionId);
  const busName = (id: string) => tried.design.buses.find((b) => b.id === id)?.name ?? id;
  const n = p?.installations.length ?? 0;
  return (
    <section className="callout stack shared-edit" aria-label="Preview of the change" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3 ref={head} tabIndex={-1}>Change {r?.name} {r?.label} ({r?.state})</h3>
      <Problems title="This cannot be done" problems={tried.problems} />
      {p && (
        <>
          <p>This changes {plural(n, 'installation')}, {plural(p.transmissions.length, 'transmission')} and {plural(p.subscriptions.length, 'subscription')}.</p>
          {p.rows.length > 0 && (
            <div className="scroll-x shared-rows">
              <table className="t" aria-label="What changes" style={{ minWidth: 560 }}>
                <thead><tr><th scope="col">LRU</th><th scope="col">Transmission</th><th scope="col">Bus</th><th scope="col">Received by</th><th scope="col">Bus load</th></tr></thead>
                <tbody>
                  {p.rows.map((x) => (
                    <tr key={x.id}>
                      <th scope="row">{x.publisher ? deviceName(tried.design, x.publisher) : <span className="warn">No publisher</span>}</th>
                      <td className="mono">{x.id}</td>
                      <td>{busName(x.bus)}</td>
                      <td>{list(x.receivers.map((y) => deviceName(tried.design, y))) || <span className="muted">Nobody</span>}</td>
                      <td>{x.load.before === x.load.after ? <>{x.load.after} <span className="muted">no change</span></> : `${x.load.before} → ${x.load.after}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Findings title="New findings" tone="warn" of={p.comes} />
          <Findings title="Findings that go" of={p.goes} />
          {tried.notes.length > 0 && <div><h4>To settle afterwards</h4><ul className="edit-list">{tried.notes.map((x) => <li key={x.record + x.text}>{x.text}</li>)}</ul></div>}
          <p className="muted">Wiring, values set on one LRU, and who listens to whom stay as they are.</p>
        </>
      )}
      <Problems title="Nothing was changed" problems={failed} />
      <div className="row">
        {p && <button type="button" className="btn primary" onClick={() => { const done = view.run(edit); setFailed(done.problems); if (!done.problems.length) onApplied(done); }}>{n > 1 ? `Change all ${n}` : 'Change'}</button>}
        <button type="button" className="btn" onClick={onCancel}>{p ? 'Back' : 'Close'}</button>
      </div>
    </section>
  );
}

function Findings({ title, tone, of }: { title: string; tone?: 'warn'; of: InstanceFinding[] }) {
  return of.length > 0 && (
    <div>
      <h4 className={tone}>{title}</h4>
      <ul className="edit-list">
        {of.slice(0, FINDINGS_SHOWN).map((f) => <li key={f.item + f.text}>{f.level}: {f.text}</li>)}
        {of.length > FINDINGS_SHOWN && <li className="muted">And {of.length - FINDINGS_SHOWN} more.</li>}
      </ul>
    </div>
  );
}
