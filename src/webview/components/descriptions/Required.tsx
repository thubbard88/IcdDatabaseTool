import { useId } from 'react';
import type { Wire } from '../../lib/descriptions/resembles';
import { isNumeric, readNumber, type Problems, type SignalForm } from '../../lib/newSignal';
import { Editing } from '../readOnly/Editing';
import { Field } from './Field';

/** What the new signals will not state, for the list of what is created. */
export function unstatedText(forms: SignalForm[]): string {
  const lacks = [
    ...(forms.some((f) => !f.rateHz.trim()) ? ['rate'] : []),
    ...(forms.some((f) => isNumeric(f.type) && !f.resolution.trim()) ? ['resolution'] : []),
  ];
  if (!lacks.length) return '';
  const what = `no required ${lacks.join(' or ')}`;
  return forms.length > 1 ? ` One or more of the new signals state ${what}.` : ` The new signal states ${what}.`;
}

/** What the aircraft requires of a new signal, apart from what the word or frame sends. Both boxes may stay empty, and nothing fills them (issue 361). */
export function Required({ form, wire, problems, onChange }: { form: SignalForm; wire: Wire; problems: Problems; onChange: (x: Partial<SignalForm>) => void }) {
  const heading = useId();
  const numeric = isNumeric(form.type);
  const carrier = wire.at.split(/[ ,]/)[0];
  const [rate, step] = [readNumber(form.rateHz), numeric ? readNumber(form.resolution) : undefined];
  const [sent, scale] = [readNumber(wire.rate), numeric ? readNumber(wire.scale) : undefined];
  const unit = form.unit.trim() ? ` ${form.unit.trim()}` : '';
  const short = [
    ...(rate !== undefined && sent !== undefined && sent > 0 && sent < rate ? [`${sent} Hz is slower than the ${rate} Hz required`] : []),
    ...(step !== undefined && step > 0 && scale !== undefined && scale > step ? [`steps of ${scale}${unit} are coarser than the ${step}${unit} required`] : []),
  ].join(', and ');
  return (
    <div className="entry-required" role="group" aria-labelledby={heading}>
      <h4 id={heading}>What the aircraft requires</h4>
      <p className="muted">Leave {numeric ? 'both boxes' : 'the box'} empty if nobody has stated it: it then reads “Not stated”, and can be entered later on the signal. The rate{numeric ? ' and scale' : ''} of the {carrier} {numeric ? 'are' : 'is'} what the LRU sends, and {numeric ? 'are' : 'is'} not taken as a requirement.</p>
      <Editing><div className="entry-fields">
        <Field label="Required rate (Hz)" problem={problems.rateHz}>{(about) => <input {...about} inputMode="decimal" value={form.rateHz} placeholder="Not stated" onChange={(e) => onChange({ rateHz: e.target.value })} />}</Field>
        {numeric && <Field label="Required resolution" problem={problems.resolution}>{(about) => <input {...about} inputMode="decimal" value={form.resolution} placeholder="Not stated" onChange={(e) => onChange({ resolution: e.target.value })} />}</Field>}
      </div></Editing>
      <p role="status" className={short ? 'warn' : 'sr-only'}>{short ? `As typed, ${short}. It can be saved: Checks reports it where an installed LRU sends it.` : ''}</p>
    </div>
  );
}
