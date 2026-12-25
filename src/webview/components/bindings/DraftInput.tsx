import { useId, useRef, useState, type InputHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';
import { useReadOnly } from '../readOnly/Editing';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & {
  value: string;
  onCommit: (value: string) => void;
  /** Moves the focus away, after Enter or Escape. */
  onLeave: () => void;
  onBlurred?: () => void;
  /** Why an entry would not be taken. It is shown at the box, and what was typed stays. */
  refusal?: (value: string) => string | undefined;
  /** What was typed to open the box. */
  seed?: string;
};

/**
 * A box whose edit counts once: Enter or leaving it applies what is typed, Escape leaves the value as it was.
 * The edit is applied as the focus leaves, so that each one is a step of Undo of its own.
 */
export function DraftInput({ value, onCommit, onLeave, onBlurred, refusal, seed, ...rest }: Props) {
  const readOnly = useReadOnly();
  const [draft, setDraft] = useState(seed);
  const [refused, setRefused] = useState<string>();
  const why = useId();
  const typed = useRef(seed);
  const drop = () => { typed.current = undefined; setDraft(undefined); setRefused(undefined); };
  /** False when what is typed is refused: then it stays in the box. */
  const commit = () => {
    const text = typed.current;
    // Without the right to edit what was typed stays in the box until it is back.
    if (readOnly && text !== undefined && text !== value) return false;
    if (text !== undefined && text !== value) {
      const no = refusal?.(text);
      if (no !== undefined) { setRefused(no); return false; }
    }
    drop();
    if (text !== undefined && text !== value) onCommit(text);
    return true;
  };
  return (
    <>
    <input
      {...rest}
      readOnly={!!readOnly || rest.readOnly}
      title={readOnly ?? rest.title}
      value={draft ?? value}
      aria-invalid={refused ? true : undefined}
      aria-describedby={refused ? why : undefined}
      onChange={(e) => { typed.current = e.target.value; setDraft(e.target.value); setRefused(undefined); }}
      onBlur={() => { if (commit()) onBlurred?.(); }}
      onKeyDown={(e) => {
        // The keys of the box are not those of the grid around it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') drop();
          else if (readOnly && typed.current !== undefined && typed.current !== value) return;
          else if (typed.current !== undefined && typed.current !== value && refusal?.(typed.current) !== undefined) { commit(); return; }
          onLeave();
          commit();
          return;
        }
        // Save takes what is typed with it.
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') flushSync(commit);
        else e.stopPropagation();
      }}
    />
    {refused && <span id={why} className="bd-refused" role="alert">{refused}</span>}
    </>
  );
}
