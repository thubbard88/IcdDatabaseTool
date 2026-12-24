import { useEffect, useMemo, useRef, useState } from 'react';
import { trialIds } from '../../lib/instances/sharedEdit';
import { changesTogether, findingsBetween, upgradeWith, type Picks } from '../../lib/instances/upgrade';
import { deviceName, interfaceRevision } from '../../lib/instances/values';
import type { InstanceView } from '../../lib/instances/view';
import { list, plural } from '../../lib/routing';
import { Level } from '../ui';
import { Problems } from './Revisions';
import './installation.css';

/** Moves installations of one interface to another revision of it: what changes for each, what no longer fits, and what the person has to choose. One edit. */
export function UpgradeReview({ view, interfaceId, devices, to, onDone, onCancel }: {
  view: InstanceView;
  /** InterfaceDefinition.id */
  interfaceId: string;
  /** The LRUs that are ticked at first. Without any, all that are not on the revision yet. */
  devices?: string[];
  /** The revision to go to. Without one, the newest. */
  to?: string;
  onDone: (said: string) => void;
  onCancel: () => void;
}) {
  const { design } = view;
  const revisions = design.interfaces.find((x) => x.id === interfaceId)?.revisions ?? [];
  const pinned = design.devices.filter((x) => revisions.some((r) => r.id === x.interfaceRevision));
  const [target, setTarget] = useState(to ?? revisions.at(-1)?.id ?? '');
  const movable = pinned.filter((x) => x.interfaceRevision !== target);
  const [ticked, setTicked] = useState(() => new Set(devices ?? movable.map((x) => x.id)));
  const [picks, setPicks] = useState<Picks>({});
  const [failed, setFailed] = useState<string[]>([]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.focus(); box.current?.scrollIntoView?.({ block: 'nearest' }); }, []);

  const chosen = movable.filter((x) => ticked.has(x.id)).map((x) => x.id);
  const key = chosen.join(' ');
  const trial = useMemo(() => {
    const ids = key ? key.split(' ') : [];
    if (!ids.length) return undefined;
    const done = upgradeWith(design, ids, target, picks, trialIds());
    const lost = done.notes.filter((n) => n.kind === 'value lost');
    // An LRU that loses a value or needs a choice is shown on its own.
    const apart = new Set([...done.choices, ...lost].flatMap((x) => x.device ?? []));
    return { ...done, lost, groups: changesTogether(design, done.design, ids, apart), ...findingsBetween(design, done.design) };
  }, [design, key, target, picks]);

  const label = interfaceRevision(design, target)?.label ?? target;
  const name = interfaceRevision(design, target)?.name ?? interfaceId;
  const tick = (id: string, on: boolean) => setTicked((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  const apply = () => {
    const done = view.run((d, newId) => upgradeWith(d, chosen, target, picks, newId));
    setFailed(done.problems);
    if (!done.problems.length) onDone(`${chosen.length === 1 ? `${deviceName(design, chosen[0])} is` : `${plural(chosen.length, 'LRU')} are`} now on ${name} ${label}. Undo takes it back.`);
  };

  return (
    <section
      ref={box} tabIndex={-1} className="callout stack" aria-label={`Upgrade ${name}`}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
    >
      <h3>Upgrade {name}</h3>
      <label className="field" style={{ maxWidth: 320 }}>
        <span>To revision</span>
        <select value={target} onChange={(e) => { setTarget(e.target.value); setPicks({}); }}>
          {revisions.map((r) => <option key={r.id} value={r.id}>{r.label}, {r.state}</option>)}
        </select>
      </label>
      {movable.length === 0 ? <p>Every LRU with this interface is on {label} already.</p> : (
        <fieldset className="inst-set">
          <legend>LRUs to upgrade</legend>
          {movable.map((x) => (
            <label key={x.id} className="inst-tick">
              <input type="checkbox" checked={ticked.has(x.id)} onChange={(e) => tick(x.id, e.target.checked)} />
              <span>{x.name ?? x.id} <span className="muted">on {interfaceRevision(design, x.interfaceRevision)?.label}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      {trial?.groups.map(({ devices: [id, ...more], changes }) => {
        const mine = trial.choices.filter((c) => c.device === id);
        const lost = trial.lost.filter((n) => n.device === id);
        const names = list([id, ...more].map((x) => deviceName(design, x)));
        return (
          <section key={id} aria-label={names} className="inst-each">
            <h4>{names}</h4>
            {changes.length > 0 && <ul className="edit-list">{changes.map((x, i) => <li key={i}>{x}</li>)}</ul>}
            {lost.map((n) => <p key={n.record} className="warn">{n.text}</p>)}
            {mine.map((c) => (
              <label key={c.key} className="field inst-choice">
                <span className="warn">{c.text}</span>
                <select value={picks[c.key] ?? ''} disabled={!c.options.length} onChange={(e) => setPicks({ ...picks, [c.key]: e.target.value })}>
                  <option value="">{c.otherwise}</option>
                  {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            ))}
          </section>
        );
      })}
      {trial && !trial.problems.length && (
        <>
          <div className="inst-open">
            <h4>Open after this</h4>
            {trial.comes.length === 0 ? <p>No new findings.</p> : <ul className="edit-list">{trial.comes.map((f, i) => <li key={i}><Level level={f.level === 'Information' ? 'Info' : f.level} /> {f.text}</li>)}</ul>}
          </div>
          {trial.goes.length > 0 && <div className="inst-open"><h4>Settled by this</h4><ul className="edit-list">{trial.goes.map((f, i) => <li key={i}>{f.text}</li>)}</ul></div>}
          <p className="muted">Wiring, sources that still fit and values set here stay, unless you chose otherwise above. LRUs that are not ticked stay as they are.</p>
        </>
      )}
      <Problems title="This cannot be done" problems={failed.length ? failed : trial?.problems ?? []} />
      <div className="row">
        <button type="button" className="btn primary" disabled={!trial || trial.problems.length > 0} onClick={apply}>
          {chosen.length === 1 ? `Upgrade ${deviceName(design, chosen[0])}` : `Upgrade ${plural(chosen.length, 'LRU')}`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
