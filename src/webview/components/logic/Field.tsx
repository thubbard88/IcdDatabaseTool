import { useState, type KeyboardEvent } from 'react';
import { useUnapplied } from '../Unapplied';

/** Fields of the inspector. Each change is one edit, and a refusal stands under its field. */

/** What all fields of the inspector are called among the forms with values that are not applied. */
export const FIELD = 'logic-field';

/**
 * Taken over on Enter or when the field is left. Where the value, or the type and unit that it is meant in (`means`), became
 * another one since the typing began, it is not taken over without a word: only Enter does so, once that was said.
 * What was refused, or not taken over yet, stays in the field, and leaving the page then asks first.
 */
export function Text({ label, value, onDo, name, means }: { label: string; value: string; onDo: (text: string) => string | undefined; name?: string; means?: string }) {
  const [draft, setDraft] = useState<{ text: string; over: string; means?: string; told?: boolean }>();
  const [why, setWhy] = useState<string>();
  useUnapplied(FIELD, label, draft !== undefined && draft.text !== value, () => { setDraft(undefined); setWhy(undefined); });
  const type = (text: string) => { setDraft(draft ? { ...draft, text, told: false } : { text, over: value, means }); setWhy(undefined); };
  const commit = (sure: boolean) => {
    if (!draft || (draft.told && !sure)) return;
    if (!draft.told && draft.text !== value && (draft.over !== value || draft.means !== means)) {
      const is = (v: string, unit: string | undefined) => `${v || 'empty'}${unit ? ` (${unit})` : ''}`;
      setDraft({ ...draft, told: true });
      setWhy(`This was ${is(draft.over, draft.means)} when you began to type, and is ${is(value, means)} now. Press Enter to use what you typed, or Escape to leave it.`);
      return;
    }
    const refused = draft.text === value ? undefined : onDo(draft.text);
    setWhy(refused);
    setDraft(refused === undefined ? undefined : { ...draft, over: value, means, told: false });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') commit(true);
    else if (e.key === 'Escape') { setDraft(undefined); setWhy(undefined); }
  };
  return (
    <div className="bk-field">
      <label><span>{label}</span><input name={name} value={draft?.text ?? value} aria-invalid={why !== undefined || undefined} onChange={(e) => type(e.target.value)} onBlur={() => commit(false)} onKeyDown={onKeyDown} /></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}

/** A choice that takes effect at once. */
export function Choice({ label, value, options, onDo, name }: { label: string; value: string; options: readonly (readonly [value: string, text: string])[]; onDo: (value: string) => string | undefined; name?: string }) {
  const [why, setWhy] = useState<string>();
  return (
    <div className="bk-field">
      <label><span>{label}</span><select name={name} value={value} onChange={(e) => setWhy(onDo(e.target.value))}>{options.map(([v, text], i) => <option key={i} value={v}>{text}</option>)}</select></label>
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}
