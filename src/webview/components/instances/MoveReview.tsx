import { useEffect, useMemo, useRef, useState } from 'react';
import { byInterface, moveWith } from '../../lib/instances/move';
import { trialIds } from '../../lib/instances/sharedEdit';
import type { InstanceDesign, MessageDefinition, PublishedMessage } from '../../lib/instances/types';
import { changesOf, findingsBetween, type Picks } from '../../lib/instances/upgrade';
import { definitionRevision, deviceName } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { plural } from '../../lib/routing';
import { Level } from '../ui';
import { Problems } from './Revisions';
import './installation.css';

const nameOf = (d: InstanceDesign, m: PublishedMessage) => (m.publisher ? deviceName(d, m.publisher) : m.id);

/** Moves LRUs without an interface to another revision of a message, with the review that an upgrade of an interface has. One edit. */
export function MoveReview({ view, definition, to, onDone, onCancel }: {
  view: InstanceView;
  definition: MessageDefinition;
  /** The revision to go to at first. */
  to: string;
  onDone: (said: string, revision: string) => void;
  onCancel: () => void;
}) {
  const { design } = view;
  const { revisions } = definition;
  const [target, setTarget] = useState(to);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState<Picks>({});
  const [failed, setFailed] = useState<string[]>([]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.scrollIntoView?.({ block: 'nearest' }); }, []);

  const movable = design.messages.filter((m) => m.definition !== target && revisions.some((r) => r.id === m.definition) && !byInterface(design, m));
  const chosen = movable.filter((m) => !off.has(m.id));
  const key = chosen.map((m) => m.id).join(' ');
  const trial = useMemo(() => {
    const ids = key ? key.split(' ') : [];
    if (!ids.length) return undefined;
    const done = moveWith(design, ids, target, picks, trialIds());
    const each = ids.map((id) => {
      const m = design.messages.find((x) => x.id === id)!;
      const records = new Set(design.realizations.filter((r) => r.messageId === id).flatMap((r) => [`encoding:${r.id}`, ...r.frames.map((f) => f.id)]));
      return { id, name: nameOf(design, m), records, changes: m.publisher === undefined ? [] : changesOf(design, done.design, m.publisher) };
    });
    return { ...done, each, ...findingsBetween(design, done.design) };
  }, [design, key, target, picks]);

  const { name, label } = definitionRevision(design, target)!;
  const tick = (id: string, on: boolean) => { const next = new Set(off); if (on) next.delete(id); else next.add(id); setOff(next); };
  const who = chosen.length === 1 ? nameOf(design, chosen[0]) : plural(chosen.length, 'LRU');
  const apply = () => {
    const done = view.run((d, newId) => moveWith(d, chosen.map((m) => m.id), target, picks, newId));
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${who} ${chosen.length === 1 ? 'is' : 'are'} now on ${name} ${label}. Undo takes it back.`, target);
  };

  return (
    <section ref={box} tabIndex={-1} className="callout stack" style={{ marginBottom: 14 }} aria-label={`Move to another revision of ${name}`} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h3>Move to another revision of {name}</h3>
      <label className="field" style={{ maxWidth: 320 }}>
        <span>To revision</span>
        <select value={target} onChange={(e) => { setTarget(e.target.value); setPicks({}); }}>
          {revisions.map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state}</option>)}
        </select>
      </label>
      {movable.length === 0 ? <p>Every LRU without an interface is on {label} already.</p> : (
        <fieldset className="inst-set">
          <legend>LRUs to move</legend>
          {movable.map((m) => (
            <label key={m.id} className="inst-tick">
              <input type="checkbox" checked={!off.has(m.id)} onChange={(e) => tick(m.id, e.target.checked)} />
              <span>{nameOf(design, m)} <span className="muted">on {definitionRevision(design, m.definition)?.label}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {trial?.each.map((x) => (
        <section key={x.id} aria-label={x.name} className="inst-each">
          <h4>{x.name}</h4>
          {x.changes.length > 0 && <ul className="edit-list">{x.changes.map((text, i) => <li key={i}>{text}</li>)}</ul>}
          {trial.notes.filter((n) => n.kind === 'value lost' && x.records.has(n.record)).map((n) => <p key={n.record} className="warn">{n.text}</p>)}
          {trial.choices.filter((c) => x.records.has(c.key)).map((c) => (
            <label key={c.key} className="field inst-choice">
              <span className="warn">{c.text}</span>
              <select value={picks[c.key] ?? ''} disabled={!c.options.length} onChange={(e) => setPicks({ ...picks, [c.key]: e.target.value })}>
                <option value="">{c.otherwise}</option>
                {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          ))}
        </section>
      ))}
      {trial && !trial.problems.length && (
        <>
          <div className="inst-open">
            <h4>Open after this</h4>
            {trial.comes.length === 0 ? <p>No new findings.</p> : <ul className="edit-list">{trial.comes.map((f, i) => <li key={i}><Level level={f.level === 'Information' ? 'Info' : f.level} /> {f.text}</li>)}</ul>}
          </div>
          {trial.goes.length > 0 && <div className="inst-open"><h4>Settled by this</h4><ul className="edit-list">{trial.goes.map((f, i) => <li key={i}>{f.text}</li>)}</ul></div>}
          <p className="muted">Buses, receivers and values set for one LRU stay. LRUs that are not ticked stay as they are.</p>
        </>
      )}
      <Problems title="This cannot be done" problems={failed.length ? failed : trial?.problems ?? []} />
      <div className="row">
        <button type="button" className="btn primary" disabled={!trial || trial.problems.length > 0} onClick={apply}>{chosen.length ? `Move ${who}` : 'Move'}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
