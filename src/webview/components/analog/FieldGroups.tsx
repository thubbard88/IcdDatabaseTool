import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Basis } from '../../../core/model/types';
import { describeValue, fieldRef, fromText, toText, valueOf, type AnalogField, type FieldGroup, type Side } from '../../../core/analogEdit';
import { leaving } from '../../lib/openEdits';
import { useChanged, useUnapplied } from '../Unapplied';

/** The field being edited, and how to change which one it is. Only one is open at a time. */
export interface Editing {
  /** fieldRef() of the open field. */
  open?: string;
  onOpen: (ref: string | undefined) => void;
  onSet: (side: Side, key: string, value: unknown) => void;
}

/** In place of a figure nobody has stated. It opens the field, so that the gap can be filled where it is noticed. */
export function NotStated({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="an-missing" aria-label={`Not stated: enter ${label}`} onClick={onClick}>Not stated</button>;
}

/** Groups of fields for one end. Those a reader needs less often start closed, with a count of what is missing. */
export function FieldGroups({ side, name, node, groups, editing, closed = [] }: { side: Side; name: string; node: unknown; groups: FieldGroup[]; editing: Editing; closed?: string[] }) {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set(closed));
  return (
    <>
      {groups.map((g) => {
        const missing = g.fields.filter((f) => valueOf(node, f.key) === undefined).length;
        // A field reached from elsewhere has to be in view.
        const open = !shut.has(g.title) || g.fields.some((f) => fieldRef(side, f.key) === editing.open);
        const toggle = () => { if (open) editing.onOpen(undefined); setShut((s) => { const next = new Set(s); if (open) next.add(g.title); else next.delete(g.title); return next; }); };
        return (
          <section key={g.title} className="an-group">
            <h4><button type="button" className="an-toggle" aria-expanded={open} aria-label={`${g.title} of ${name}`} onClick={() => (open ? leaving(toggle, 'field') : toggle())}><span aria-hidden="true">{open ? '▾' : '▸'}</span> {g.title}<span className="muted">{missing ? ` ${missing} not stated` : ''}</span></button></h4>
            {open && <div className="an-fields">{g.fields.map((f) => <FieldRow key={f.key} field={f} side={side} name={name} value={valueOf(node, f.key)} editing={editing} />)}</div>}
          </section>
        );
      })}
    </>
  );
}

function FieldRow({ field: f, side, name, value, editing }: { field: AnalogField; side: Side; name: string; value: unknown; editing: Editing }) {
  const ref = fieldRef(side, f.key);
  const open = editing.open === ref;
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    // Closing the form takes the focus with it. It goes back to the button that opened the form.
    if (was.current && !open && (document.activeElement === document.body || !document.activeElement)) button.current?.focus();
    was.current = open;
  }, [open]);
  const about = `${f.label.toLowerCase()} of ${name}`;
  if (open) return <FieldForm field={f} name={name} value={value} onApply={(v) => { editing.onSet(side, f.key, v); editing.onOpen(undefined); }} onCancel={() => editing.onOpen(undefined)} />;
  const known = value as { basis?: Basis; ref?: string } | undefined;
  return (
    <div className="an-field">
      <span className="an-label">{f.label}</span>
      <span className="an-value">
        {value === undefined
          ? <button ref={button} type="button" className="an-missing" aria-label={`Not stated: enter ${about}`} onClick={() => editing.onOpen(ref)}>Not stated</button>
          : <button ref={button} type="button" className="an-edit" aria-label={`${describeValue(f, value)}: change ${about}`} title="Change" onClick={() => editing.onOpen(ref)}>{describeValue(f, value)}</button>}
        {known?.basis && <span className={known.basis === 'assumed' ? 'an-basis warn' : 'an-basis'}>{known.basis}{known.ref ? `, ${known.ref}` : ''}</span>}
      </span>
    </div>
  );
}

export function FieldForm({ field: f, name, value, onApply, onCancel }: { field: AnalogField; name: string; value: unknown; onApply: (value: unknown) => void; onCancel: () => void }) {
  const [text, setText] = useState(() => toText(f, value));
  useUnapplied('field', `${f.label} of ${name}`, useChanged(text));
  const [bad, setBad] = useState<{ problem: string; part: string }>();
  const id = useId();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = fromText(f, text, value);
    if ('problem' in r) setBad(r);
    else onApply(r.value);
  };
  return (
    <form className="an-form" aria-label={`${f.label} of ${name}`} noValidate onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
      <strong>{f.label}</strong>
      {f.help && <p className="muted">{f.help}</p>}
      <div className="an-parts">
        {f.parts.map((part, i) => {
          const common = { value: text[part.name] ?? '', autoFocus: i === 0, 'aria-invalid': bad?.part === part.name, 'aria-describedby': bad?.part === part.name ? `${id}-bad` : undefined };
          const set = (v: string) => { setBad(undefined); setText((t) => ({ ...t, [part.name]: v })); };
          const options = part.type === 'yesno' ? [['yes', 'Yes'], ['no', 'No']] as const : part.options;
          return (
            <label key={part.name} className={`field${part.type === 'text' ? ' an-wide' : ''}`}>
              <span>{part.label}{part.unit ? `, ${part.unit}` : ''}{part.optional ? ' (optional)' : ''}</span>
              {options
                ? <select {...common} onChange={(e) => set(e.target.value)}><option value="">Choose</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : <input {...common} inputMode={part.type === 'text' ? undefined : 'decimal'} onChange={(e) => set(e.target.value)} />}
            </label>
          );
        })}
      </div>
      {bad && <p id={`${id}-bad`} className="error" role="alert">{bad.problem}</p>}
      <div className="row">
        <button type="submit" className="btn primary">Apply</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {!f.required && value !== undefined && <button type="button" className="btn danger" onClick={() => onApply(undefined)}>Clear</button>}
      </div>
    </form>
  );
}
