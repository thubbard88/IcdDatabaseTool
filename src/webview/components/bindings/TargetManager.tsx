import { useState } from 'react';
import { allTargets, isBuiltIn } from '../../lib/bindings/data';
import { addTarget, changeTarget, type Edited } from '../../lib/bindings/edit';
import { movedTarget } from '../../lib/bindings/targetList';
import { plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Project, Target } from '../../model/types';
import { Editing } from '../readOnly/Editing';
import { useUnapplied } from '../Unapplied';
import { DraftInput } from './DraftInput';
import { RecorderNames } from './RecorderNames';

const NEW = { name: '', key: '', kind: 'software' as 'software' | 'observer', names: 'lru' as 'lru' | 'target' };
const KINDS = { software: 'Software, which can run an LRU', observer: 'Recorder, which only records' };
const NAMES = { lru: 'One program per LRU', target: 'One program for all' };

/** The targets: add, rename, change the key, order, retire and restore. Nothing is deleted. Close stays on where the project cannot be edited. */
export function TargetManager({ adding, onClose }: { adding: boolean; onClose: () => void }) {
  const { project: p, update } = useProject();
  const [draft, setDraft] = useState(NEW);
  const [refused, setRefused] = useState<string>();
  const [status, setStatus] = useState('');
  useUnapplied('add-target', 'New target', JSON.stringify(draft) !== JSON.stringify(NEW));
  const targets = allTargets(p);
  const bound = (id: string) => p.signalBindings?.filter((b) => b.target === id).length ?? 0;

  /** Makes an edit, or says why it is not made. */
  const make = (edit: (x: Project) => Edited, done: string) => {
    const r = edit(p);
    setRefused(r.refused);
    setStatus(r.refused === undefined ? done : '');
    if (r.refused === undefined) update((x) => edit(x).project ?? x);
    return r.refused === undefined;
  };
  const box = (t: Target, field: 'name' | 'key', label: string) => (
    <label className="field">
      <span>{label}</span>
      <DraftInput
        className="bd-in" aria-label={`${label} of ${t.name}`} value={t[field] ?? ''}
        refusal={(v) => changeTarget(p, t.id, { [field]: v.trim() }).refused}
        onCommit={(v) => make((x) => changeTarget(x, t.id, { [field]: v.trim() }), '')}
        onLeave={() => (document.activeElement as HTMLElement).blur()}
      />
    </label>
  );
  const add = () => {
    // A recorder is one program.
    const fields = { ...draft, names: draft.kind === 'observer' ? 'target' as const : draft.names, name: draft.name.trim(), key: draft.key.trim() };
    if (make((x) => addTarget(x, fields), `${fields.name} is added. Save to keep it.`)) setDraft(NEW);
  };

  return (
    <section className="panel bd-whole stack" aria-label="Targets">
      <div className="panel-head">
        <h2>Targets</h2>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </div>
      <Editing>
      <ul className="bd-targets">
        {targets.map((t, i) => (
          <li key={t.id} data-target={t.id} className={t.retired ? 'retired' : undefined}>
            {box(t, 'name', 'Name')}
            {box(t, 'key', 'Key')}
            <div className="bd-about muted">
              {[isBuiltIn(t.id) ? 'Built in' : t.kind === 'observer' ? 'Recorder' : 'Software', isBuiltIn(t.id) ? undefined : plural(bound(t.id), 'signal binding'), t.retired ? 'retired, and hidden' : undefined].filter(Boolean).join(' · ')}
            </div>
            <div className="row">
              <button type="button" className="btn" aria-label={`Move ${t.name} earlier`} disabled={i === 0} onClick={() => make((x) => movedTarget(x, t.id, -1), '')}>↑</button>
              <button type="button" className="btn" aria-label={`Move ${t.name} later`} disabled={i === targets.length - 1} onClick={() => make((x) => movedTarget(x, t.id, 1), '')}>↓</button>
              {!isBuiltIn(t.id) && (t.retired
                ? <button type="button" className="btn" aria-label={`Restore ${t.name}`} onClick={() => make((x) => changeTarget(x, t.id, { retired: undefined }), `${t.name} is restored.`)}>Restore</button>
                : (
                  <button
                    type="button" className="btn" aria-label={`Retire ${t.name}`}
                    onClick={() => make((x) => changeTarget(x, t.id, { retired: true }), `${t.name} is retired. ${plural(bound(t.id), 'signal binding')} hidden and kept.`)}
                  >
                    {bound(t.id) ? `Retire, hides ${plural(bound(t.id), 'binding')}` : 'Retire'}
                  </button>
                ))}
            </div>
            {t.kind === 'observer' && !t.retired && p.integrationNewer === undefined && <RecorderNames target={t} />}
          </li>
        ))}
      </ul>
      <form className="bd-add" aria-label="Add a target" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label className="field"><span>Name of the new target</span><input className="bd-in" autoFocus={adding} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="field"><span>Its key</span><input className="bd-in mono" value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} /></label>
        <label className="field">
          <span>Kind</span>
          <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as typeof draft.kind })}>
            {Object.entries(KINDS).map(([v, words]) => <option key={v} value={v}>{words}</option>)}
          </select>
        </label>
        {draft.kind === 'software' && (
          <label className="field">
            <span>Names</span>
            <select value={draft.names} onChange={(e) => setDraft({ ...draft, names: e.target.value as typeof draft.names })}>
              {Object.entries(NAMES).map(([v, words]) => <option key={v} value={v}>{words}</option>)}
            </select>
          </label>
        )}
        <button type="submit" className="btn primary">Add target</button>
      </form>
      </Editing>
      {refused && <p className="bd-refused" role="alert">{refused}</p>}
      {status && <p className="muted" role="status">{status}</p>}
    </section>
  );
}
