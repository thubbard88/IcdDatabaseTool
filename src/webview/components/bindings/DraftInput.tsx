import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';

/** What was typed in a box and not taken, or not yet, once another row or cell stands in its place. */
export interface Draft { text: string; label: string }
/** Those of a page, by the place of their box, so that nothing typed is lost when the row changes. */
export const Drafts = createContext<{ held: ReadonlyMap<string, Draft>; hold: (place: string, draft?: Draft) => void }>({ held: new Map(), hold: () => {} });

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
  /** Which box it is, for as long as the page is open: what is typed in it is found there again. */
  place?: string;
};

/**
 * A box whose edit counts once: Enter or leaving it applies what is typed, Escape leaves the value as it was.
 * The edit is applied as the focus leaves, so that each one is a step of Undo of its own.
 */
export function DraftInput({ value, onCommit, onLeave, onBlurred, refusal, seed, place, ...rest }: Props) {
  const { held, hold } = useContext(Drafts);
  const kept = place === undefined ? undefined : held.get(place)?.text;
  const [draft, setDraft] = useState(seed);
  const [refused, setRefused] = useState<string>();
  const why = useId();
  const typed = useRef(seed);
  /** What leaving the box applies: what is typed, or what was kept of before. */
  const now = useRef(seed);
  now.current = typed.current ?? kept;
  const keep = (text?: string) => { if (place !== undefined && text !== held.get(place)?.text) hold(place, text === undefined ? undefined : { text, label: String(rest['aria-label'] ?? 'an entry') }); };
  const drop = () => { typed.current = now.current = undefined; setDraft(undefined); setRefused(undefined); keep(); };
  // The box goes without being left, as when its row does: what is in it stays.
  const last = useRef(keep);
  last.current = keep;
  useLayoutEffect(() => () => { if (typed.current !== undefined && typed.current !== shown.current) last.current(typed.current); }, []);
  const shown = useRef(value);
  shown.current = value;
  /** False when what is typed is refused: then it stays in the box. */
  const commit = () => {
    const text = now.current;
    if (text !== undefined && text !== value) {
      const no = refusal?.(text);
      if (no !== undefined) { setRefused(no); keep(text); return false; }
    }
    drop();
    if (text !== undefined && text !== value) onCommit(text);
    return true;
  };
  const reason = refused ?? (draft === undefined && kept !== undefined && kept !== value ? refusal?.(kept) ?? 'Not applied yet. Enter applies it, Escape leaves it as it was.' : undefined);
  return (
    <>
    <input
      {...rest}
      value={draft ?? kept ?? value}
      aria-invalid={reason ? true : undefined}
      aria-describedby={reason ? why : undefined}
      onChange={(e) => { typed.current = now.current = e.target.value; setDraft(e.target.value); setRefused(undefined); }}
      onBlur={() => { if (commit()) onBlurred?.(); }}
      onKeyDown={(e) => {
        // The keys of the box are not those of the grid around it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') drop();
          else if (now.current !== undefined && now.current !== value && refusal?.(now.current) !== undefined) { commit(); return; }
          onLeave();
          commit();
          return;
        }
        // Save takes what is typed with it.
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') flushSync(commit);
        else e.stopPropagation();
      }}
    />
    {reason && <span id={why} className="bd-refused" role={refused === undefined ? undefined : 'alert'}>{reason}</span>}
    </>
  );
}
