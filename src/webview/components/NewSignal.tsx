import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { emptyForm, formProblems, isNumeric, nextRow, nextSignalId, type EnumRow, type SignalForm } from '../lib/newSignal';
import type { Project, Signal } from '../model/types';
import { Panel } from './ui';
import './newSignal.css';

const TYPES: { value: Signal['type']; label: string }[] = [
  { value: 'float', label: 'Float' }, { value: 'uint', label: 'Unsigned integer' }, { value: 'bool', label: 'Boolean' }, { value: 'enum', label: 'Enumeration' },
];

/** Asks for the logical definition of a signal. What is typed stays here until Create is pressed without a problem. */
export function NewSignal({ project, onCreate, onCancel }: { project: Project; onCreate: (form: SignalForm) => void; onCancel: () => void }) {
  const [form, setForm] = useState(emptyForm);
  // Problems are shown from the first attempt on, so that an empty form does not open full of errors.
  const [tried, setTried] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const uid = useId();
  const problems = tried ? formProblems(project, form) : {};
  const set = (patch: Partial<SignalForm>) => setForm({ ...form, ...patch });
  const setRow = (i: number, patch: Partial<EnumRow>) => set({ enumValues: form.enumValues.map((r, k) => (k === i ? { ...r, ...patch } : r)) });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const now = formProblems(project, form);
    if (!Object.keys(now).length) { onCreate(form); return; }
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
  const text = (field: 'name' | 'unit' | 'min' | 'max' | 'resolution' | 'rateHz' | 'latencyMs', label: string, help?: string) => (
    <div className="field">
      <label className="field">
        <span>{label}</span>
        <input type="text" value={form[field]} onChange={(e) => set({ [field]: e.target.value })} autoFocus={field === 'name'} autoComplete="off" {...control(field, !!help)} />
      </label>
      {note(field, help)}
    </div>
  );

  return (
    <Panel title="New signal" note={<>Its ID will be <span className="mono">{nextSignalId(project)}</span></>}>
      <form
        ref={ref} className="new-signal" aria-label="New signal" noValidate onSubmit={submit}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) onCancel(); }}
      >
        <p className="muted new-signal-note">Only the name is needed now. Anything left blank is shown as missing on the signal’s page. Once committed, a specification is fixed, and changing it means a new signal.</p>
        <div className="new-signal-grid">
          {text('name', 'Name', 'For example [Calibrated Airspeed]. Brackets are added for you.')}
          <label className="field">
            <span>Type</span>
            <select value={form.type} onChange={(e) => set({ type: e.target.value as Signal['type'] })}>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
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
          {form.update === 'periodic' && text('rateHz', 'Update rate (Hz)')}
          {text('latencyMs', 'Latency limit (ms)')}
        </div>
        <label className="field">
          <span>Description</span>
          <textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <div className="row">
          <button type="submit" className="btn primary">Create</button>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <span role="status" className="error new-signal-note">{Object.keys(problems).length > 0 ? 'Not created yet. Fix the marked fields first.' : ''}</span>
        </div>
      </form>
    </Panel>
  );
}
