import { useRef, useState, type InputHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'> & {
  value: string;
  onCommit: (value: string) => void;
  /** Moves the focus away, after Enter or Escape. */
  onLeave: () => void;
  onBlurred?: () => void;
};

/**
 * A box whose edit counts once: Enter or leaving it applies what is typed, Escape leaves the value as it was.
 * The edit is applied as the focus leaves, so that each one is a step of Undo of its own.
 */
export function DraftInput({ value, onCommit, onLeave, onBlurred, ...rest }: Props) {
  const [draft, setDraft] = useState<string>();
  const typed = useRef<string | undefined>(undefined);
  const drop = () => { typed.current = undefined; setDraft(undefined); };
  const commit = () => {
    const text = typed.current;
    drop();
    if (text !== undefined && text !== value) onCommit(text);
  };
  return (
    <input
      {...rest}
      value={draft ?? value}
      onChange={(e) => { typed.current = e.target.value; setDraft(e.target.value); }}
      onBlur={() => { commit(); onBlurred?.(); }}
      onKeyDown={(e) => {
        // The keys of the box are not those of the grid around it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') drop();
          onLeave();
          commit();
          return;
        }
        // Save takes what is typed with it.
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') flushSync(commit);
        else e.stopPropagation();
      }}
    />
  );
}
