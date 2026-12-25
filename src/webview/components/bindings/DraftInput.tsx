import { useId, useRef, type InputHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';
import { useReadOnly } from '../readOnly/Editing';
import { useTyped } from '../readOnly/useTyped';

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
  const why = useId();
  const box = useRef<HTMLInputElement>(null);
  const { draft, note: refused, type, drop, commit, changed, stays } = useTyped({
    value, readOnly, seed, box, key: `typed:${why}`, name: rest['aria-label'] ?? 'a box',
    apply: (text) => {
      const no = refusal?.(text);
      if (no === undefined) onCommit(text);
      return no;
    },
    onReturned: onBlurred,
  });
  return (
    <>
    <input
      {...rest}
      ref={box}
      readOnly={!!readOnly || rest.readOnly}
      title={readOnly ?? rest.title}
      value={draft ?? value}
      aria-invalid={refused ? true : undefined}
      aria-describedby={refused ? why : undefined}
      onChange={(e) => type(e.target.value)}
      onBlur={() => { if (commit()) onBlurred?.(); }}
      onKeyDown={(e) => {
        // The keys of the box are not those of the grid around it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') drop();
          // Refused, or not to be applied yet: it stays in the box, with the reason.
          else if (stays() || (changed() && refusal?.(draft!) !== undefined)) { commit(true); return; }
          onLeave();
          commit(e.key === 'Enter');
          return;
        }
        // Save takes what is typed with it.
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') flushSync(() => commit(true));
        else e.stopPropagation();
      }}
    />
    {refused && <span id={why} className="bd-refused" role="alert">{refused}</span>}
    </>
  );
}
