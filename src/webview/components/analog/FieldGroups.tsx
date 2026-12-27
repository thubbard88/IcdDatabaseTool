import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Basis } from '../../../core/model/types';
import { describeValue, fieldRef, fromText, toText, valueOf, type AnalogField, type FieldGroup, type Side } from '../../../core/analogEdit';
import { leaving } from '../../lib/openEdits';
import type { Say } from '../../../core/instances/hardwareWrite';
import { ownAt, typedFor, unchanged, type SharedField } from '../../lib/hardware/here';
import { forgetTyped } from '../../lib/router';
import { canChange, CannotChange, newWhom, Origin, sayOf, WhomFields, type WhomDraft } from '../hardware/Whom';
import { useChanged, useUnapplied } from '../Unapplied';
import './analog.css';

/** The field being edited, and how to change which one it is. Only one is open at a time. */
export interface Editing {
  /** fieldRef() of the open field. */
  open?: string;
  onOpen: (ref: string | undefined) => void;
  /** `of` is there for a value that the description says. Gives why it was refused. */
  onSet: (side: Side, key: string, value: unknown, of?: { shared: SharedField; say: Say }) => string | void;
}
/** For a field that the description of the LRU says. Undefined for one of the LRU itself. */
export type SharedOf = (field: AnalogField) => SharedField | undefined;

/** In place of a figure nobody has stated. It opens the field, so that the gap can be filled where it is noticed. */
export function NotStated({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="an-missing" aria-label={`Not stated: enter ${label}`} onClick={onClick}>Not stated</button>;
}

/** Groups of fields for one end. Those a reader needs less often start closed, with a count of what is missing. */
export function FieldGroups({ side, name, node, groups, editing, closed = [], sharedOf }: { side: Side; name: string; node: unknown; groups: FieldGroup[]; editing: Editing; closed?: string[]; sharedOf?: SharedOf }) {
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set(closed.filter((t) => !groups.some((g) => g.title === t && g.fields.some((f) => typedFor(sharedOf?.(f)))))));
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
            {open && <div className="an-fields">{g.fields.map((f) => {
              const ref = fieldRef(side, f.key);
              const shared = sharedOf?.(f);
              return <FieldRow key={f.key} field={f} name={name} value={valueOf(node, f.key)} open={editing.open === ref} onOpen={(on) => editing.onOpen(on ? ref : undefined)} onSet={(v, say) => editing.onSet(side, f.key, v, shared && say && { shared, say })} shared={shared} />;
            })}</div>}
          </section>
        );
      })}
    </>
  );
}

interface RowProps {
  field: AnalogField;
  name: string;
  value: unknown;
  open: boolean;
  onOpen: (on: boolean) => void;
  /** Gives why it was refused. `say` is there for a value of the description. */
  onSet: (value: unknown, say?: Say) => string | void;
  shared?: SharedField;
  /** What is wrong with a value that has the right form. */
  check?: (value: unknown) => string | undefined;
}
/** One value, which its form takes the place of. */
export function FieldRow({ field: f, name, value, open, onOpen, onSet, shared, check }: RowProps) {
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    // Closing the form takes the focus with it, and so does taking a value back. It goes to the button that opens the form.
    if (was.current && !open && (document.activeElement === document.body || !document.activeElement)) button.current?.focus();
    was.current = open;
  });
  // The reader is back from the description, where this form had sent them.
  useEffect(() => { if (!open && typedFor(shared)) onOpen(true); }, []);
  const about = `${f.label.toLowerCase()} of ${name}`;
  if (open) return <FieldForm field={f} name={name} value={value} shared={shared} check={check} onApply={(v, say) => { const why = onSet(v, say); if (why) return why; onOpen(false); }} onCancel={() => onOpen(false)} />;
  const known = value as { basis?: Basis; ref?: string } | undefined;
  return (
    <div className="an-field">
      <span className="an-label">{f.label}</span>
      <span className="an-value">
        {value === undefined
          ? <button ref={button} type="button" className="an-missing" aria-label={`Not stated: enter ${about}`} onClick={() => onOpen(true)}>Not stated</button>
          : <button ref={button} type="button" className="an-edit" aria-label={`${describeValue(f, value)}: change ${about}`} title="Change" onClick={() => onOpen(true)}>{describeValue(f, value)}</button>}
        {known?.basis && <span className={known.basis === 'assumed' ? 'an-basis warn' : 'an-basis'}>{known.basis}{known.ref ? `, ${known.ref}` : ''}</span>}
        {shared && <Origin shared={shared} name={name} onTaken={() => { was.current = true; }} />}
      </span>
    </div>
  );
}

export function FieldForm({ field: f, name, value, shared, check, onApply, onCancel }: { field: AnalogField; name: string; value: unknown; onApply: (value: unknown, say?: Say) => string | void; onCancel: () => void } & Pick<RowProps, 'shared' | 'check'>) {
  const [before] = useState(() => typedFor(shared));
  useEffect(() => { if (before) forgetTyped(); }, [before]);
  const [text, setText] = useState(() => before?.text ?? toText(f, value));
  const [whom, setWhom] = useState<WhomDraft>(() => (before ? { who: before.who, reason: before.reason } : newWhom(shared)));
  const changed = useChanged([text, whom]);
  // What came back with the reader is still not applied.
  useUnapplied('field', `${f.label} of ${name}`, changed || (!!before && !unchanged([before.text, before.reason], [toText(f, value), newWhom(shared).reason])), shared && onCancel);
  const [bad, setBad] = useState<{ problem: string; part?: string }>();
  const id = useId();
  const apply = (next: unknown) => {
    const wrong = check?.(next);
    if (wrong) return setBad({ problem: wrong, part: f.parts[0].name });
    const say = shared && sayOf(whom);
    if (shared && unchanged(next, value) && !ownAt(shared).length) return onCancel();
    if (say && 'problem' in say) return setBad(say);
    const why = onApply(next, say);
    if (why) setBad({ problem: why });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = fromText(f, text, value);
    if ('problem' in r) setBad(r);
    else apply(r.value);
  };
  const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } };
  if (shared && !canChange(shared)) {
    return (
      <div className="an-form" role="group" aria-label={`${f.label} of ${name}`} onKeyDown={escape}>
        <strong>{f.label}</strong>
        <CannotChange shared={shared} text={text} />
        <div className="row"><button type="button" className="btn" autoFocus onClick={onCancel}>Close</button></div>
      </div>
    );
  }
  return (
    <form className="an-form" aria-label={`${f.label} of ${name}`} noValidate onSubmit={submit} onKeyDown={escape}>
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
      {shared && <WhomFields shared={shared} text={text} value={whom} onChange={(x) => { setBad(undefined); setWhom(x); }} bad={bad && bad.part === undefined ? `${id}-bad` : undefined} />}
      {bad && <p id={`${id}-bad`} className="error" role="alert">{bad.problem}</p>}
      <div className="row">
        <button type="submit" className="btn primary">Apply</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        {!f.required && value !== undefined && <button type="button" className="btn danger" onClick={() => apply(undefined)}>Clear</button>}
      </div>
    </form>
  );
}
