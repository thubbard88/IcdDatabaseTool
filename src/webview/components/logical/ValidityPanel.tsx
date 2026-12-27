import { useRef, useState } from 'react';
import { setValidity, type Validity } from '../../../core/editSignal';
import { useProject } from '../../model/store';
import type { Signal } from '../../../core/model/types';
import { useUnfinished } from '../inspector/unfinished';
import { KeyValue, Panel } from '../ui';
import './logical.css';
import { useChanged, useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';

const FIELDS: { key: keyof Validity; label: string; hint: string }[] = [
  { key: 'validWhen', label: 'Valid when', hint: 'A condition, for example [Air Data Valid] is true' },
  { key: 'staleAfter', label: 'Stale after', hint: 'A time, for example 100 ms' },
  { key: 'valueOnLoss', label: 'Value on loss', hint: 'What a receiver uses instead, for example the last valid value' },
  { key: 'positiveDirection', label: 'Positive direction', hint: 'What a positive value means, for example nose up' },
  { key: 'owner', label: 'Owner', hint: 'The person or team that answers for this signal' },
];

/** What is not part of the fixed specification, so it can be edited at any time. */
export function ValidityPanel({ signal: s }: { signal: Signal }) {
  const { update } = useProject();
  const [draft, setDraft] = useState<Validity>();
  useUnapplied('validity', 'Validity, loss and owner', useChanged(draft));
  useUnfinished(!!draft);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setDraft(undefined);
    // The button is drawn again once the form has gone.
    setTimeout(() => button.current?.focus());
  };
  return (
    <Panel
      title="Validity, loss and owner"
      actions={draft ? undefined : <Editing><button ref={button} type="button" className="btn" aria-label="Edit validity, loss and owner" onClick={() => setDraft(Object.fromEntries(FIELDS.map((f) => [f.key, s[f.key] ?? ''])))}>Edit</button></Editing>}
    >
      {!draft ? <KeyValue rows={FIELDS.map((f) => [f.label, s[f.key]])} /> : (
        <form
          className="edit-fields" aria-label="Validity, loss and owner" onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) close(); }}
          onSubmit={(e) => {
            e.preventDefault();
            update((p) => setValidity(p, s.id, draft));
            close();
          }}
        >
          {FIELDS.map((f, i) => (
            <div key={f.key} className="field">
              <Editing><label className="field">
                <span>{f.label}</span>
                <input type="text" value={draft[f.key] ?? ''} autoFocus={i === 0} autoComplete="off" aria-describedby={`validity-${f.key}`} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
              </label></Editing>
              <span id={`validity-${f.key}`} className="muted">{f.hint}</span>
            </div>
          ))}
          <div className="row">
            <Editing><button type="submit" className="btn primary">Apply</button></Editing>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
      <p className="muted" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.5 }}>Every receiver uses the same rules, so a lost signal is handled the same way in each LRU. Changing them does not make a new signal.</p>
    </Panel>
  );
}
