import { useState, type KeyboardEvent } from 'react';

/** Fields of the inspector. Each change is one edit, and a refusal stands under its field. */

/** Taken over on Enter or when the field is left. */
export function Text({ label, value, onDo, name }: { label: string; value: string; onDo: (text: string) => string | undefined; name?: string }) {
  const [draft, setDraft] = useState<string>();
  const [why, setWhy] = useState<string>();
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setDraft(undefined); setWhy(undefined); }
  const commit = () => {
    if (draft === undefined) return;
    const refused = draft === value ? undefined : onDo(draft);
    setWhy(refused);
    if (refused === undefined) setDraft(undefined);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') { setDraft(undefined); setWhy(undefined); }
  };
  return (
    <div className="bk-field">
      <label><span>{label}</span><input name={name} value={draft ?? value} aria-invalid={why !== undefined || undefined} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} /></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A choice that takes effect at once. */
export function Choice({ label, value, options, onDo, name }: { label: string; value: string; options: readonly (readonly [value: string, text: string])[]; onDo: (value: string) => string | undefined; name?: string }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label><span>{label}</span><select name={name} value={value} onChange={(e) => setWhy(onDo(e.target.value))}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}
