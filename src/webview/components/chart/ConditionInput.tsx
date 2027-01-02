import { useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { useUnapplied } from '../Unapplied';
import { Editing } from '../readOnly/Editing';
import { wordBefore, type Checked } from './condition';

/**
 * A condition as it is typed. What is wrong is said while typing, with line and column and what was expected, and the unit of
 * each number. It is kept on Enter or when the field is left, also when it is wrong.
 */
export function ConditionInput({ form, name, value, words, check, onDo, onConfirm, inputRef }: {
  /** The form that it is in, and what the question calls that form when it is left with something typed. */
  form: string;
  name: string;
  value: string;
  words: string[];
  check: (draft: string) => Checked;
  /** Answers why it was refused, or nothing when it was done. */
  onDo: (text: string) => string | undefined;
  onConfirm?: () => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const id = useId().replace(/:/g, '');
  const [draft, setDraft] = useState<string>();
  const [why, setWhy] = useState<string>();
  const [caret, setCaret] = useState(0);
  const [offer, setOffer] = useState(false);
  const [at, setAt] = useState(-1);
  const input = useRef<HTMLInputElement | null>(null);
  useUnapplied(form, name, draft !== undefined && draft.trim() !== value, () => { setDraft(undefined); setWhy(undefined); });
  const text = draft ?? value;
  const word = wordBefore(text, caret);
  const found = offer && word ? words.filter((w) => w.toLowerCase().startsWith(word.toLowerCase()) && w !== word).slice(0, 8) : [];
  const now = check(text);

  const commit = () => {
    setOffer(false);
    if (draft === undefined) return;
    const refused = draft.trim() === value ? undefined : onDo(draft);
    setWhy(refused);
    if (refused === undefined) setDraft(undefined);
  };
  const take = (w: string) => {
    const next = text.slice(0, caret - word.length) + w + text.slice(caret);
    const to = caret - word.length + w.length;
    setDraft(next);
    setCaret(to);
    setOffer(false);
    requestAnimationFrame(() => input.current?.setSelectionRange(to, to));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + found.length) % found.length);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && found[at] !== undefined) {
      e.preventDefault();
      take(found[at]);
    } else if (e.key === 'Enter') commit();
    else if (e.key === 'Escape') {
      e.stopPropagation();
      if (found.length) setOffer(false);
      else { setDraft(undefined); setWhy(undefined); }
    }
  };
  return (
    <div className="bk-field">
      <label htmlFor={id}>Condition. Empty: always true</label>
      <input
        id={id} ref={(el) => { input.current = el; if (typeof inputRef === 'function') inputRef(el); else if (inputRef) inputRef.current = el; }}
        value={text} spellCheck={false} autoComplete="off" role="combobox" aria-expanded={!!found.length} aria-controls={`${id}-list`}
        aria-activedescendant={found[at] === undefined ? undefined : `${id}-${at}`} aria-invalid={now.problems.length > 0 || undefined} aria-describedby={`${id}-said`}
        onChange={(e) => { setDraft(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setOffer(true); setAt(-1); }}
        onBlur={commit} onKeyDown={onKeyDown}
      />
      <ul className="ct-complete" id={`${id}-list`} role="listbox" aria-label="Words that fit here" hidden={!found.length}>
        {found.map((w, i) => (
          // Pressed, and not clicked: the field is not left.
          <li key={w} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); take(w); }}>{w}</li>
        ))}
      </ul>
      <div id={`${id}-said`} aria-live="polite">
        {now.problems.map((x) => <p key={x} className="bk-why">{x}</p>)}
        {now.old.map((x) => <p key={x} className="bk-why">{x}</p>)}
        {now.notes.map((x) => <p key={x} className="ct-note secondary">{x}</p>)}
      </div>
      {onConfirm && draft === undefined && now.old.length > 0 && <Editing><button type="button" className="btn" onClick={onConfirm}>The number is right as it is</button></Editing>}
      {why !== undefined && <p className="bk-why" role="alert">{why}</p>}
    </div>
  );
}
