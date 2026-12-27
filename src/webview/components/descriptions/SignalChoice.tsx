import { useMemo, useRef } from 'react';
import { shortfall } from '../../../core/descriptions/shortfall';
import { signalGroups } from '../../lib/descriptions/signalGroups';
import type { Signal } from '../../../core/model/types';
import type { Wire } from '../../lib/descriptions/resembles';
import type { InstanceView } from '../../lib/instances/view';
import type { MessagePick, SignalPick } from '../../lib/descriptions/entry';
import type { Place } from '../../../core/descriptions/waiting';
import { isNumeric, type Problems, type SignalForm } from '../../../core/newSignal';
import { Field } from './Field';
import { Required } from './Required';
import { Resembles } from './Resembles';
import { Editing } from '../readOnly/Editing';

/**
 * The signal in the bits that are being entered: one that exists, or a new one. This is the one place where the signal of
 * an entry is chosen.
 */
export function SignalChoice({ legend = 'Signal in these bits', view, place, message, wire, value, problems, onChange }: { legend?: string; view: InstanceView; place: Place; message: MessagePick; wire: Wire; value: SignalPick; problems: Problems; onChange: (x: SignalPick) => void }) {
  const { form } = value;
  const set = (change: Partial<SignalForm>) => onChange({ ...value, form: { ...form, ...change } });
  const { design: d, project } = view;
  const { signals } = project;
  // Kept while something else is typed, as a project can hold thousands.
  const options = useMemo(() => signalGroups(project, d, place, message).map(({ label, signals: of }) => {
    const list = of.map((s: Signal) => <option key={s.id} value={s.id}>{s.name} · {s.type}{s.unit ? ` · ${s.unit}` : ''}{s.range ? ` · ${s.range}` : ''}</option>);
    return label ? <optgroup key={label} label={label}>{list}</optgroup> : list;
  }), [project, d, place.revisionId, message.output, message.subsystem]);
  const chosen = value.id ? signals.find((s) => s.id === value.id) : undefined;
  const short = chosen && shortfall({ rate: chosen.onChange ? '' : String(chosen.rateHz ?? ''), step: chosen.resolution ?? '' }, { rate: wire.rate, step: wire.scale }, chosen.unit ?? '');
  const carrier = wire.at.split(/[ ,]/)[0];
  const chooser = useRef<HTMLSelectElement>(null);
  const name = useRef<HTMLInputElement>(null);
  // The button that was pressed goes away, so the focus goes to the box that it changed.
  const pick = (id: string) => { onChange({ ...value, id }); chooser.current?.focus(); };
  return (
    <fieldset className="entry-signal">
      <legend>{legend}</legend>
      <Editing><div className="entry-fields">
        <Field label="Choose one, or make a new one" problem={problems.signal}>
          {(about) => (
            <select {...about} ref={chooser} value={value.id} onChange={(e) => onChange({ ...value, id: e.target.value })}>
              <option value="">New signal</option>
              {options}
            </select>
          )}
        </Field>
        {!value.id && <>
          <Field label="Name of the new signal" problem={problems.name}>{(about) => <input {...about} ref={name} value={form.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Type" problem={problems.type}>
            {(about) => (
              <select {...about} value={form.type} onChange={(e) => set({ type: e.target.value as Signal['type'] })}>
                {!form.type && <option value="">Choose</option>}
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
      </div></Editing>
      {!value.id && <Required form={form} wire={wire} expected={!!place.expects} problems={problems} onChange={set} />}
      <p role="status" className={short?.step || short?.rate ? 'warn' : 'sr-only'}>{short && (short.step || short.rate) ? `As typed, the ${carrier} carries ${chosen!.name} with ${[short.rate && 'a rate', short.step && 'steps'].filter(Boolean).join(' and ')} short of what is required: ${[short.rate, short.step].filter(Boolean).join(', and ')}. It can be saved: Checks reports it.` : ''}</p>
      {(!value.id || value.id !== value.was) && <Resembles view={view} wire={wire} value={value} onReuse={pick} onNew={() => pick('')} onName={() => name.current?.focus()} />}
    </fieldset>
  );
}
