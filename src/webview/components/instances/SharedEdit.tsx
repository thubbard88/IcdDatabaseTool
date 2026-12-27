import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sharedPreview, trialIds } from '../../../core/instances/sharedEdit';
import { reachOf } from '../../../core/instances/preview';
import { touchedMessages } from '../../../core/instances/touched';
import type { Edited, InstanceDesign, NewId, Note } from '../../../core/instances/types';
import { definitionRevision, deviceName, interfaceRevision } from '../../../core/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { list, plural } from '../../../core/routing';
import { canonical } from '../../../core/sha256';
import { useOutcome } from '../../model/analysis';
import { projectWith } from '../../../core/editRecords';
import type { Project } from '../../../core/model/types';
import { alsoExpected, describedIn, forSenderOnly } from '../../../core/expected/ownCopy';
import { followText, receiversAfter, replacedSignals, wireChanges } from '../../../core/expected/wireChanges';
import { AlsoExpected, OWN_COPY } from './AlsoExpected';
import { Findings } from './Findings';
import { Touched } from './Touched';
import { Problems } from './Revisions';
import './instances.css';
import { Editing } from '../readOnly/Editing';

/** How much a change of shared revisions reaches: each transmission with the load of its bus, and what comes or goes with it, where the screen does not say that itself. */
export function SharedReach({ before, after, revisionIds, notes = [], outcome, projects }: { before: InstanceDesign; after: InstanceDesign; revisionIds: string[]; notes?: Note[]; outcome?: ReturnType<typeof useOutcome>; /** The project before and after the edit, for the list of what it touches. */ projects: { from: Project; to: Project } }) {
  const p = useMemo(() => sharedPreview(before, after, revisionIds), [before, after, revisionIds]);
  // The revision reaches more than the edit changes: an LRU that has it can send other messages, and need others.
  const changed = useMemo(() => {
    const messages = touchedMessages(projects.from, projects.to);
    const read = new Map(after.subscriptions.map((s) => [s.id, s.messageId]));
    return { rows: p.rows.filter((x) => messages.has(x.message) || x.load.before !== x.load.after), subscriptions: p.subscriptions.filter((id) => messages.has(read.get(id)!)).length, sources: canonical(before.subscriptions) !== canonical(after.subscriptions) };
  }, [p, projects.from, projects.to, before, after]);
  const all = changed.rows.length === p.rows.length && p.rows.length > 0;
  const wire = useMemo(() => wireChanges(before, after), [before, after]);
  const shared = useMemo(() => describedIn(before, after), [before, after]);
  const replaced = useMemo(() => replacedSignals(before, after).size, [before, after]);
  const receivers = useMemo(() => receiversAfter(before, after), [before, after]);
  const busName = (id: string) => after.buses.find((b) => b.id === id)?.name ?? id;
  return (
    <>
      <p>
        {!all && (p.installations.length ? `${plural(p.installations.length, 'LRU')} ${p.installations.length === 1 ? 'uses' : 'use'} this revision. ` : 'No LRU uses this revision yet. ')}
        {changed.rows.length || changed.subscriptions
          ? `This changes ${all ? `${plural(p.installations.length, 'installation')}, ` : ''}${plural(changed.rows.length, 'message on a bus', 'messages on a bus')} and ${plural(changed.subscriptions, 'received message')}.`
          : p.installations.length > 0 && `No frame${changed.sources ? ' or bus load' : ', bus load or source'} changes.`}
      </p>
      {shared.map((x) => <p key={x.name}><strong>{x.name} is described for {list(x.by)}.</strong> This changes {x.by.length > 1 ? 'all of them' : 'it there'}.</p>)}
      {wire.length > 0 && (
        <div className="scroll-x">
          <table className="t" aria-label="Before and after">
            <thead><tr><th scope="col">On the wire</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
            <tbody>{wire.map((x) => <tr key={x.what + x.before + x.after}><th scope="row">{x.what}</th><td>{x.before}</td><td>{x.after}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {replaced > 0 && !receivers.refuse.length && <p>The new {replaced === 1 ? 'signal takes' : 'signals take'} the place of the old {replaced === 1 ? 'one' : 'ones'} at the sender and in what the receivers expect, so no receiver loses {replaced === 1 ? 'it' : 'them'}.</p>}
      {receivers.refuse.map((x) => <p key={x} className="warn">{x}</p>)}
      {receivers.follow.length > 0 && <p>{followText(receivers.follow)}</p>}
      {changed.rows.length > 0 && (
        <div className="scroll-x shared-rows">
          <table className="t" aria-label="What changes" style={{ minWidth: 560 }}>
            <thead><tr><th scope="col">LRU</th><th scope="col">ID</th><th scope="col">Bus</th><th scope="col">Receivers</th><th scope="col">Bus load</th></tr></thead>
            <tbody>
              {changed.rows.map((x) => (
                <tr key={x.id}>
                  <th scope="row">{x.publisher ? deviceName(after, x.publisher) : <span className="warn">No sender</span>}</th>
                  <td className="mono">{x.id}</td>
                  <td>{busName(x.bus)}</td>
                  <td>{list(x.receivers.map((y) => deviceName(after, y))) || <span className="muted">Nobody</span>}</td>
                  <td>{x.load.before === x.load.after ? <>{x.load.after} <span className="muted">no change</span></> : `${x.load.before} → ${x.load.after}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Touched from={projects.from} to={projects.to} />
      {outcome && <Findings of={outcome} />}
      {notes.length > 0 && <div><h4>To settle afterwards</h4><ul className="edit-list">{notes.map((x) => <li key={x.record + x.text}>{x.text}</li>)}</ul></div>}
      <p className="muted">Wiring, values set on one LRU, and which sources a receiver has stay as they are.</p>
    </>
  );
}

/** "Change all 3", for the button that applies it. */
export const changeAll = (d: InstanceDesign, revisionIds: string[]): string => {
  const n = new Set(revisionIds.flatMap((id) => reachOf(d, id).installations)).size;
  return n > 1 ? `Change all ${n}` : 'Change';
};

/**
 * What an edit of a shared revision would do, before it is applied: how much it reaches, each transmission with the
 * load of its bus, and the findings that come or go. Applying it is one edit, which one Undo takes back.
 */
export function SharedEdit({ view, revisionId, edit, onApplied, onCancel, children }: {
  view: InstanceView;
  /** The revision that is edited, of a definition or an interface. */
  revisionId: string;
  edit: (d: InstanceDesign, newId: NewId) => Edited;
  onApplied: (done: Edited) => void;
  onCancel: () => void;
  /** What the edit changes, where the caller knows it better. It stands first. */
  children?: ReactNode;
}) {
  const d = view.design;
  const tried = useMemo(() => edit(d, trialIds()), [d, edit]);
  const next = useMemo(() => projectWith(view.project, tried.design), [view.project, tried]);
  const outcome = useOutcome(view.project, next);
  const ids = useMemo(() => [revisionId], [revisionId]);
  const [failed, setFailed] = useState<string[]>([]);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); head.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const r = definitionRevision(d, revisionId) ?? interfaceRevision(d, revisionId);
  const can = !tried.problems.length;
  const expected = useMemo(() => alsoExpected(d, tried.design), [d, tried]);
  const refuse = useMemo(() => (expected.length ? receiversAfter(d, forSenderOnly(edit)(d, trialIds()).design).refuse : []), [d, edit, expected]);
  const run = (how: typeof edit) => { const done = view.run(how); setFailed(done.problems); if (!done.problems.length) onApplied(done); };
  return (
    <section className="callout stack shared-edit" aria-label="Preview of the change" onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3 ref={head} tabIndex={-1}>Change {r?.name} {r?.label} ({r?.state})</h3>
      <Problems title="This cannot be done" problems={tried.problems} />
      {can && children}
      {can && <AlsoExpected cases={expected} refuse={refuse} />}
      {can && <SharedReach before={d} after={tried.design} revisionIds={ids} notes={tried.notes} outcome={outcome} projects={{ from: view.project, to: next }} />}
      <Problems title="Nothing was changed" problems={failed} />
      <div className="row">
        {can && expected.length > 0 && <Editing><button type="button" className="btn primary" onClick={() => run(forSenderOnly(edit))}>{OWN_COPY}</button></Editing>}
        {can && <Editing><button type="button" className={expected.length ? 'btn' : 'btn primary'} disabled={outcome.state === 'pending'} onClick={() => run(edit)}>{changeAll(tried.design, ids)}</button></Editing>}
        <button type="button" className="btn" onClick={onCancel}>{can ? 'Back' : 'Close'}</button>
      </div>
    </section>
  );
}
