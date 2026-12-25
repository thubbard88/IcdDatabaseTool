import { createContext, useContext, useId, useRef, type InputHTMLAttributes } from 'react';
import { flushSync } from 'react-dom';
import { useReadOnly } from '../readOnly/Editing';
import { useTyped, type Typed } from '../readOnly/useTyped';

/** What was typed in a box and not taken, or not yet, once another row or cell stands in its place. */
export interface Draft extends Typed { label: string }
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
  const readOnly = useReadOnly();
  const { held, hold } = useContext(Drafts);
  const earlier = place === undefined ? undefined : held.get(place);
  const kept = earlier?.text;
  const why = useId();
  const box = useRef<HTMLInputElement>(null);
  const { draft, note: refused, type, drop, commit, changed, stays } = useTyped({
    value, readOnly, seed, box, key: `typed:${why}`, name: rest['aria-label'] ?? 'a box', earlier,
    keep: place === undefined ? undefined : (x) => hold(place, x && { ...x, label: String(rest['aria-label'] ?? 'an entry') }),
    apply: (text) => {
      const no = refusal?.(text);
      if (no === undefined) onCommit(text);
      return no;
    },
    onReturned: onBlurred,
  });
  const reason = refused ?? (draft === undefined && kept !== undefined && kept !== value ? refusal?.(kept) ?? 'Not applied yet. Enter applies it, Escape leaves it as it was.' : undefined);
  return (
    <>
    <input
      {...rest}
      ref={box}
      readOnly={!!readOnly || rest.readOnly}
      title={readOnly ?? rest.title}
      value={draft ?? kept ?? value}
      aria-invalid={reason ? true : undefined}
      aria-describedby={reason ? why : undefined}
      onChange={(e) => type(e.target.value)}
      onBlur={() => { if (commit()) onBlurred?.(); }}
      onKeyDown={(e) => {
        // The keys of the box are not those of the grid around it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') drop();
          // Refused, or not to be applied yet: it stays in the box, with the reason.
          else if (stays() || (changed() && refusal?.(draft ?? kept!) !== undefined)) { commit(true); return; }
          onLeave();
          commit(e.key === 'Enter');
          return;
        }
        // Save takes what is typed with it.
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') flushSync(() => commit(true));
        else e.stopPropagation();
      }}
    />
    {reason && <span id={why} className="bd-refused" role={refused === undefined ? undefined : 'alert'}>{reason}</span>}
    </>
  );
}
