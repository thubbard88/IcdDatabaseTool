import { Fragment, useId, useMemo, useState, type FormEvent } from 'react';
import { fieldsOfEncoding } from '../../../core/instances/definitionFields';
import { at, definitionEdit, definitionText, type DefinitionText } from '../../../core/instances/sharedEdit';
import type { DefinitionRevision } from '../../../core/instances/types';
import type { InstanceView } from '../../lib/instances/view';
import '../frame/frameSettings.css';
import { SharedEdit } from './SharedEdit';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

/** What a working definition says of the message and its frames, for every LRU that sends it. Nothing changes before the preview is confirmed. */
export function DefinitionForm({ view, revision: r, installations: n, arrive, onDone, onClose }: { view: InstanceView; revision: DefinitionRevision; installations: number; /** The key of the box that a link was about. */ arrive?: string; onDone: (text: string) => void; onClose: () => void }) {
  const d = view.design;
  const uid = useId();
  const [typed, setTyped] = useState<DefinitionText>(() => definitionText(d, r));
  const [previewing, setPreviewing] = useState(false);
  useUnapplied('definition', `Edit ${r.name} ${r.label}`, useChanged(typed));
  const plan = useMemo(() => definitionEdit(d, r, typed), [d, r, typed]);
  const wrong = Object.keys(plan.problems).length > 0;
  const go = (e: FormEvent) => { e.preventDefault(); if (plan.differs && !wrong) setPreviewing(true); };
  if (previewing) return <SharedEdit view={view} revisionId={r.id} edit={plan.edit} onCancel={() => setPreviewing(false)} onApplied={() => onDone(n > 1 ? `Changed ${r.name} ${r.label} for all ${n}.` : `Changed ${r.name} ${r.label}.`)} />;

  const field = (key: string, label: string, value: string, set: (v: string) => void, first?: boolean) => (
    <div className="field frame-setting">
      <label className="field">
        <span>{label}</span>
        <input type="text" autoComplete="off" autoFocus={arrive ? key === arrive : first} value={value} aria-invalid={!!plan.problems[key]} aria-describedby={plan.problems[key] ? uid + key : undefined} onChange={(e) => set(e.target.value)} />
      </label>
      {plan.problems[key] && <span id={uid + key} className="error">{plan.problems[key]}</span>}
    </div>
  );
  return (
    <form className="callout stack" aria-label={`Edit ${r.name} ${r.label}`} noValidate onSubmit={go} onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose(); }}>
      <h3>{n > 1 ? `Edit for all ${n}` : `Edit ${r.name} ${r.label}`}</h3>
      {n > 1 && <p className="secondary">Every LRU that sends {r.name} {r.label} gets these values, but for those it has set itself.</p>}
      <Editing><div className="frame-setting-row">{field('name', 'Name', typed.name, (name) => setTyped({ ...typed, name }), true)}</div>
      <label className="field"><span>Description</span><textarea rows={3} value={typed.description} onChange={(e) => setTyped({ ...typed, description: e.target.value })} /></label>
      {r.encodings.map((e, i) => {
        const { title, bus, frames } = fieldsOfEncoding(d, e, i, typed.frames);
        return (
          <div key={e.id} className="stack" role="group" aria-label={e.name ?? `Encoding ${i + 1}`}>
            <h4>{title} <span className="mono muted">{e.id}</span></h4>
            {frames.map(({ id, fields }) => (
              <div key={id} className="frame-setting-row">
                {fields.map(([key, label]) => <Fragment key={key}>{field(at(id, key), label, typed.frames[id][key], (v) => setTyped({ ...typed, frames: { ...typed.frames, [id]: { ...typed.frames[id], [key]: v } } }))}</Fragment>)}
              </div>
            ))}
            {!bus && <p className="muted">No LRU sends it this way yet. Its size and jitter can be set once one does.</p>}
          </div>
        );
      })}</Editing>
      <div className="row">
        <Editing><button type="submit" className="btn primary" disabled={!plan.differs || wrong}>Preview the change</button></Editing>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <span role="status" className="muted">{wrong ? 'Fix the marked fields first.' : plan.differs ? 'Not applied yet.' : ''}</span>
      </div>
    </form>
  );
}
