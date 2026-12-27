import { useState } from 'react';
import { DELAY_HELP } from '../../lib/hints';
import type { Wire } from '../../lib/descriptions/resembles';
import { shortfall, shortText } from '../../../core/descriptions/shortfall';
import { waitWarning } from '../../../core/endToEndDelay';
import { isNumeric, readNumber, type Problems, type SignalForm } from '../../../core/newSignal';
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

/**
 * What the aircraft requires of a new signal, apart from what the word or frame sends. Closed until wanted: every box may
 * stay empty, and nothing fills them (issue 361).
 */
export function Required({ form, wire, expected, problems, onChange }: { form: SignalForm; wire: Wire; /** The word or frame is one that the unit expects, and not one that it sends. */ expected?: boolean; problems: Problems; onChange: (x: Partial<SignalForm>) => void }) {
  const numeric = isNumeric(form.type);
  const carrier = wire.at.split(/[ ,]/)[0];
  const short = shortText(shortfall({ rate: form.rateHz, step: numeric ? form.resolution : '' }, { rate: wire.rate, step: numeric ? wire.scale : '' }, form.unit));
  const rate = readNumber(wire.rate);
  const wait = rate !== undefined ? waitWarning(form.latencyMs, [{ rateHz: rate }]) : '';
  const wrong = !!(problems.rateHz || problems.resolution || problems.latencyMs || problems.endToEndMs);
  // A box that is wrong opens it, and it stays open while the box is put right.
  const [open, setOpen] = useState(false);
  if (wrong && !open) setOpen(true);
  const has = (text: string, before: string, unit = '') => (text.trim() ? [`${before}${text.trim()}${unit}`] : []);
  const filled = [...has(form.rateHz, '', ' Hz'), ...(numeric ? has(form.resolution, 'steps of ', form.unit.trim() && ` ${form.unit.trim()}`) : []), ...has(form.latencyMs, 'delay ', ' ms'), ...has(form.endToEndMs, 'limit ', ' ms')].join(', ');
  const box = (field: 'rateHz' | 'resolution' | 'latencyMs' | 'endToEndMs', label: string, hint?: string) => (
    <Field label={label} problem={problems[field]} hint={hint}>{(about) => <input {...about} inputMode="decimal" value={form[field]} placeholder="Not stated" onChange={(e) => onChange({ [field]: e.target.value })} />}</Field>
  );
  return (
    <>
      <details className="entry-required" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Requirements (optional){filled && `: ${filled}`}</summary>
        <div role="group" aria-label="What the aircraft requires">
          <p className="muted">The {numeric ? 'rate and scale' : 'rate'} of the {carrier} {numeric ? 'are' : 'is'} {expected ? 'what the unit expects' : 'what the LRU sends'}, and {numeric ? 'are' : 'is'} not taken as a requirement.</p>
          <Editing><div className="entry-fields">
            {box('rateHz', 'Required rate (Hz)')}
            {numeric && box('resolution', 'Required resolution')}
            {box('latencyMs', 'Specified delay (ms)', DELAY_HELP)}
            {box('endToEndMs', 'End-to-end limit (ms)')}
          </div></Editing>
        </div>
      </details>
      {/* Outside, so that they are seen while it is closed. */}
      <p role="status" className={short ? 'warn' : 'sr-only'}>{short ? `As typed, ${short}. It can be saved: Checks reports it where an installed LRU sends this ${carrier}.` : ''}</p>
      <p role="status" className={wait ? 'warn' : 'sr-only'}>{wait}</p>
    </>
  );
}
