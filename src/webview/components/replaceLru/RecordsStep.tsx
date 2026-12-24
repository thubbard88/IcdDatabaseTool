import { useMemo } from 'react';
import { typeOfDraft } from '../../lib/addLru';
import { checkedText, deviceOf, factRows, methodIn, rateOf, recordNotes } from '../../lib/replaceLru';
import { samplingMethods } from '../../lib/sampling';
import { Check, Pick, Text } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './ReplaceLru';

export function RecordsStep({ base, draft, edit, problems }: StepProps) {
  const old = deviceOf(base, draft);
  const type = typeOfDraft(base, draft);
  const notes = useMemo(() => recordNotes(base, draft), [base, draft]);
  const rows = factRows(base, draft);
  const checked = checkedText(base, draft);
  if (!old || !type) return <p className="callout warn">Choose the device and its replacement in step 1 first.</p>;
  const was = old.sampling?.rateHz;
  const method = methodIn(base, draft);
  const methods = samplingMethods(base);
  return (
    <div className="as-body">
      <Panel title="How it reads its inputs">
        <div className="as-form">
          <Text numeric field="rateHz" label="Reads its inputs at, Hz" value={rateOf(base, draft)} onChange={(rateHz) => edit((d) => ({ ...d, sampling: { ...d.sampling, rateHz } }))} problems={problems} hint={was ? `${was} Hz now. Leave blank if it is not known` : 'Not known now. Leave blank if it still is not'} />
          <Pick field="method" label="Sampling method" value={method} onChange={(x) => edit((d) => ({ ...d, sampling: { ...d.sampling, method: x } }))} problems={problems}>
            <option value="">Not chosen, the default is used</option>
            {method && !methods.some((m) => m.id === method) && <option value={method}>{method} (no longer exists)</option>}
            {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </Pick>
        </div>
      </Panel>
      {rows.length > 0 && (
        <Panel title="Recorded on the device" note="Entered for the old hardware">
          <div className="as-form">
            {rows.map((x) => (x.fromType
              ? <div key={x.field} className="field"><span className="as-hint">{x.label}</span><div>{x.fromType}</div><span className="as-hint">From {type.name}.{x.was !== x.fromType && ` ${x.was}, recorded on the device, is cleared.`}</span></div>
              : <Text key={x.field} field={`fact-${x.field}`} label={x.label} value={x.value} onChange={(v) => edit((d) => ({ ...d, facts: { ...d.facts, [x.field]: v } }))} problems={problems} hint={x.value === x.was ? 'As it was' : `Was ${x.was}`} />))}
          </div>
        </Panel>
      )}
      <Panel title="Stays as it is" note="To be corrected on its own screen, where it does not hold for the new hardware">
        {notes.length ? <ul className="as-list">{notes.map((n) => <li key={n}>{n}</li>)}</ul> : <p style={{ fontSize: 13 }}>No pins, discretes, analog channels or software mappings are recorded for {old.id}.</p>}
      </Panel>
      <div className="callout">
        <Check field="checked" checked={draft.checkedFor === checked} onChange={(on) => edit((d) => ({ ...d, checkedFor: on ? checked : undefined }))} problems={problems}>
          I have looked these values and records over for {type.name}. Changing one of them takes this back.
        </Check>
      </div>
    </div>
  );
}
