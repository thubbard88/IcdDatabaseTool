import type { Wire } from '../../lib/descriptions/resembles';
import { shortfall, shortText } from '../../lib/descriptions/shortfall';
import { waitWarning } from '../../lib/endToEndDelay';
import { DELAY_LABEL } from '../NewSignal';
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

/**
 * What the aircraft requires of a new signal, apart from what the word or frame sends. Closed until wanted: every box may
 * stay empty, and nothing fills them (issue 361).
 */
export function Required({ form, wire, problems, onChange }: { form: SignalForm; wire: Wire; problems: Problems; onChange: (x: Partial<SignalForm>) => void }) {
  const numeric = isNumeric(form.type);
  const carrier = wire.at.split(/[ ,]/)[0];
  const short = shortText(shortfall({ rate: form.rateHz, step: numeric ? form.resolution : '' }, { rate: wire.rate, step: numeric ? wire.scale : '' }, form.unit));
  const rate = readNumber(wire.rate);
  const wait = rate !== undefined ? waitWarning(form.latencyMs, [{ rateHz: rate }]) : '';
  const wrong = !!(problems.rateHz || problems.resolution || problems.latencyMs || problems.endToEndMs);
  const box = (field: 'rateHz' | 'resolution' | 'latencyMs' | 'endToEndMs', label: string) => (
    <Field label={label} problem={problems[field]}>{(about) => <input {...about} inputMode="decimal" value={form[field]} placeholder="Not stated" onChange={(e) => onChange({ [field]: e.target.value })} />}</Field>
  );
  return (
    <details className="entry-required" open={wrong || undefined}>
      <summary>Requirements (optional)</summary>
      <div role="group" aria-label="What the aircraft requires">
        <p className="muted">The {numeric ? 'rate and scale' : 'rate'} of the {carrier} {numeric ? 'are' : 'is'} what the LRU sends, and {numeric ? 'are' : 'is'} not taken as a requirement.</p>
        <Editing><div className="entry-fields">
          {box('rateHz', 'Required rate (Hz)')}
          {numeric && box('resolution', 'Required resolution')}
          {box('latencyMs', DELAY_LABEL)}
          {box('endToEndMs', 'End-to-end limit (ms)')}
        </div></Editing>
        <p role="status" className={short ? 'warn' : 'sr-only'}>{short ? `As typed, ${short}. It can be saved: Checks reports it where an installed LRU sends this ${carrier}.` : ''}</p>
        <p role="status" className={wait ? 'warn' : 'sr-only'}>{wait}</p>
      </div>
    </details>
  );
}
