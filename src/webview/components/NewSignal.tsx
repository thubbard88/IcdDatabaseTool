import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { emptyForm, formProblems, isNumeric, nextRow, nextSignalId, type EnumRow, type Problems, type SignalForm } from '../../core/newSignal';
import { quickTitle } from '../lib/addWords';
import { DELAY_HELP, MAX_RATE_HELP } from '../lib/hints';
import { perSecond } from '../../core/sampling';
import type { Project, Signal } from '../../core/model/types';
import { Panel } from './ui';
import { waitWarning } from '../../core/endToEndDelay';
import './newSignal.css';
import { useChanged, useUnapplied } from './Unapplied';
import { applied } from '../lib/openEdits';
import { Editing } from './readOnly/Editing';

const TYPES: { value: Signal['type']; label: string }[] = [
  { value: 'float', label: 'Float' }, { value: 'uint', label: 'Unsigned integer' }, { value: 'bool', label: 'Boolean' }, { value: 'enum', label: 'Enumeration' },
];

interface DefinitionProps {
  title: string;
  note?: ReactNode;
  intro: ReactNode;
  initial: SignalForm;
  /** The name when it cannot be changed. Everything else still can. */
  fixedName?: string;
  problemsOf: (form: SignalForm) => Problems;
  submit: string;
  /** Said beside the buttons while a field has a problem. */
  notYet: string;
  /** Does what the form is for, or returns why it cannot. */
  onSubmit: (form: SignalForm) => string | void;
  onCancel: () => void;
  /** Frames that carry the signal already. A delay that one of them cannot meet is said as it is typed. */
  frames?: { rateHz: number; bus?: string }[];
}

/** Asks for the logical definition of a new signal. */
export function NewSignal({ project, onCreate, onCancel }: { project: Project; onCreate: (form: SignalForm) => void; onCancel: () => void }) {
  return (
    <SignalDefinition
      title={quickTitle('a signal')} note={<>Its ID will be <span className="mono">{nextSignalId(project)}</span></>}
      intro="Only the name is needed now. Anything left blank is shown as missing on the signal’s page. Once committed, a specification is fixed, and changing it means a new signal."
      initial={emptyForm()} problemsOf={(form) => formProblems(project, form)} submit="Create" notYet="Not created yet. Fix the marked fields first." onSubmit={(form) => { applied('signal'); onCreate(form); }} onCancel={onCancel}
    />
  );
}

/** The form for a signal's definition, new or not. What is typed stays here until it is submitted without a problem. */
export function SignalDefinition({ title, note: aside, intro, initial, fixedName, problemsOf, submit: action, notYet, onSubmit, onCancel, frames = [] }: DefinitionProps) {
  const [form, setForm] = useState(initial);
  useUnapplied('signal', title, useChanged(form));
  // Problems are shown from the first attempt on, so that an empty form does not open full of errors.
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState('');
  const ref = useRef<HTMLFormElement>(null);
  const uid = useId();
  const problems = tried ? problemsOf(form) : {};
  const set = (patch: Partial<SignalForm>) => {
    setForm({ ...form, ...patch });
    setRefused('');
  };
  const setRow = (i: number, patch: Partial<EnumRow>) => set({ enumValues: form.enumValues.map((r, k) => (k === i ? { ...r, ...patch } : r)) });

  const wait = waitWarning(form.latencyMs, frames);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const now = problemsOf(form);
    if (!Object.keys(now).length) { setRefused(onSubmit(form) ?? ''); return; }
    setTried(true);
    const first = [...ref.current!.querySelectorAll<HTMLElement>('[data-field]')].find((x) => x.dataset.field! in now);
    first?.focus();
  };

  /** What ties a control to its problem, or to its help while there is none. */
  const control = (field: string, help?: boolean) => ({
    'data-field': field,
    'aria-invalid': !!problems[field],
    'aria-describedby': problems[field] || help ? `${uid}${field}` : undefined,
  });
  const note = (field: string, help?: ReactNode) => (problems[field] || help
    ? <span id={`${uid}${field}`} className={`new-signal-note ${problems[field] ? 'error' : 'muted'}`}>{problems[field] ?? help}</span>
    : null);
  const text = (field: 'name' | 'unit' | 'min' | 'max' | 'resolution' | 'accuracy' | 'rateHz' | 'latencyMs' | 'endToEndMs' | 'bandwidthHz' | 'maxRate', label: string, help?: ReactNode) => (
    <div className="field">
      <label className="field">
        <span>{label}</span>
        <input type="text" value={form[field]} onChange={(e) => set({ [field]: e.target.value })} autoFocus={field === 'name'} autoComplete="off" {...control(field, !!help)} />
      </label>
      {note(field, help)}
    </div>
  );

  return (
    <Panel title={title} note={aside}>
      <form
        ref={ref} className="new-signal" aria-label={title} noValidate onSubmit={submit}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
      >
        <p className="muted new-signal-note">{intro}</p>
        <Editing><div className="new-signal-grid">
          {fixedName === undefined ? text('name', 'Name', 'For example [Calibrated Airspeed]. Brackets are added for you.') : (
            <div className="field"><span>Name</span><div className="readonly">{fixedName}</div><span className="new-signal-note muted">A replacement keeps the name.</span></div>
          )}
          <div className="field">
            <label className="field">
              <span>Type</span>
              <select value={form.type} autoFocus={fixedName !== undefined} onChange={(e) => set({ type: e.target.value as Signal['type'] })} {...control('type')}>
                {!form.type && <option value="">Choose</option>}
                {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            {note('type')}
          </div>
        </div>
        {isNumeric(form.type) && (
          <div className="new-signal-grid">
            {text('unit', 'Unit')}
            {text('min', 'Minimum')}
            {text('max', 'Maximum')}
            {text('resolution', 'Resolution')}
          </div>
        )}
        {form.type === 'enum' && (
          <fieldset>
            <legend>Enumeration values</legend>
            {form.enumValues.length > 0 && (
              <div className="scroll-x">
                <table className="t" style={{ minWidth: 560 }}>
                  <thead><tr>
                    <th scope="col" style={{ width: '18%' }}>Raw value</th><th scope="col" style={{ width: '26%' }}>Name</th><th scope="col">Meaning</th>
                    <th scope="col" style={{ width: '12%' }}>Reserved</th><th scope="col" style={{ width: '14%' }}><span className="sr-only">Remove</span></th>
                  </tr></thead>
                  <tbody>
                    {form.enumValues.map((r, i) => (
                      <tr key={i}>
                        <td><input type="text" aria-label={`Raw value ${i + 1}`} value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} {...control(`enumValues.${i}.value`)} />{note(`enumValues.${i}.value`)}</td>
                        <td><input type="text" aria-label={`Name of value ${i + 1}`} value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} {...control(`enumValues.${i}.name`)} />{note(`enumValues.${i}.name`)}</td>
                        <td><input type="text" aria-label={`Meaning of value ${i + 1}`} value={r.meaning} onChange={(e) => setRow(i, { meaning: e.target.value })} /></td>
                        <td><input type="checkbox" aria-label={`Value ${i + 1} is reserved`} checked={r.reserved} onChange={(e) => setRow(i, { reserved: e.target.checked })} /></td>
                        <td>
                          <button
                            type="button" className="btn" aria-label={`Remove value ${i + 1}`}
                            onClick={() => {
                              set({ enumValues: form.enumValues.filter((_, k) => k !== i) });
                              // The button goes with its row; keep the keyboard inside the form.
                              ref.current?.querySelector<HTMLElement>('[data-field="enumValues"]')?.focus();
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button type="button" className="btn" onClick={() => set({ enumValues: [...form.enumValues, nextRow(form.enumValues)] })} data-field="enumValues" aria-describedby={problems.enumValues ? `${uid}enumValues` : undefined}>Add value</button>
            {note('enumValues')}
          </fieldset>
        )}
        <div className="new-signal-grid">
          <label className="field">
            <span>Sent</span>
            <select value={form.update} onChange={(e) => set({ update: e.target.value as SignalForm['update'] })}>
              <option value="periodic">At a fixed rate</option>
              <option value="change">On change</option>
            </select>
          </label>
          {form.update === 'periodic' && text('rateHz', 'Required rate (Hz)')}
          {text('latencyMs', 'Specified delay (ms)', wait ? <span className="warn">{wait}</span> : DELAY_HELP)}
          {text('endToEndMs', 'End-to-end limit (ms)', 'Optional. Longest time from a new value at the sender to its use at a receiver, the bus and the receiver included')}
          {isNumeric(form.type) && text('bandwidthHz', 'Bandwidth (Hz)')}
          {isNumeric(form.type) && text('maxRate', `Fastest change (${perSecond(form.unit)})`, MAX_RATE_HELP)}
          {isNumeric(form.type) && text('accuracy', 'Accuracy, plus or minus', 'Largest error allowed at a receiver')}
        </div>
        <label className="field">
          <span>Description</span>
          <textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </label></Editing>
        <div className="row">
          <Editing><button type="submit" className="btn primary">{action}</button></Editing>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <span role="status" className="error new-signal-note">{Object.keys(problems).length > 0 ? notYet : refused}</span>
        </div>
      </form>
    </Panel>
  );
}
