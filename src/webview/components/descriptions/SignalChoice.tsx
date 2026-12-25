import type { Signal } from '../../model/types';
import type { SignalPick } from '../../lib/descriptions/entry';
import { isNumeric, type Problems, type SignalForm } from '../../lib/newSignal';
import { Field } from './Field';

/**
 * The signal in the bits that are being entered: one that exists, or a new one. This is the one place where the signal of
 * an entry is chosen.
 */
export function SignalChoice({ legend = 'Signal in these bits', signals, value, problems, onChange }: { legend?: string; signals: Signal[]; value: SignalPick; problems: Problems; onChange: (x: SignalPick) => void }) {
  const { form } = value;
  const set = (change: Partial<SignalForm>) => onChange({ ...value, form: { ...form, ...change } });
  return (
    <fieldset className="entry-signal">
      <legend>{legend}</legend>
      <div className="entry-fields">
        <Field label="Choose one, or make a new one" problem={problems.signal}>
          {(about) => (
            <select {...about} value={value.id} onChange={(e) => onChange({ ...value, id: e.target.value })}>
              <option value="">New signal</option>
              {signals.filter((s) => !s.retiredBy).map((s) => <option key={s.id} value={s.id}>{s.name} · {s.type}{s.unit ? ` · ${s.unit}` : ''}{s.range ? ` · ${s.range}` : ''}</option>)}
            </select>
          )}
        </Field>
        {!value.id && <>
          {/* Signals that resemble the name typed here belong below it (issue 307, T10). Until then a name that exists is refused. */}
          <Field label="Name of the new signal" problem={problems.name}>{(about) => <input {...about} value={form.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Type">
            {(about) => (
              <select {...about} value={form.type} onChange={(e) => set({ type: e.target.value as Signal['type'] })}>
                <option value="float">Number (float)</option><option value="uint">Whole number (uint)</option><option value="bool">On or off (bool)</option><option value="enum">One of several values (enum)</option>
              </select>
            )}
          </Field>
          {isNumeric(form.type) && <>
            <Field label="Unit, if it has one">{(about) => <input {...about} value={form.unit} onChange={(e) => set({ unit: e.target.value })} />}</Field>
            <Field label="Minimum" problem={problems.min}>{(about) => <input {...about} inputMode="decimal" value={form.min} onChange={(e) => set({ min: e.target.value })} />}</Field>
            <Field label="Maximum" problem={problems.max}>{(about) => <input {...about} inputMode="decimal" value={form.max} onChange={(e) => set({ max: e.target.value })} />}</Field>
          </>}
          {form.type === 'enum' && <Field label="Values" problem={problems.values}>{(about) => <input {...about} value={value.values} placeholder="ADC1, ADC2, STBY or 0 OFF, 1 ON" onChange={(e) => onChange({ ...value, values: e.target.value })} />}</Field>}
        </>}
      </div>
    </fieldset>
  );
}
