import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Hint as HintText } from '../lib/hints';
import './hint.css';

const GAP = 6;
const EDGE = 12;

/**
 * A "?" button that shows an explanation. The words are in lib/hints.ts.
 *
 * The text is always on the page and describes the button, so a screen reader
 * reads it without opening anything. Put it beside a label, never inside one:
 * a click there would also reach the control.
 */
export function Hint({ of }: { of: HintText }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);

  /** Fixed to the window, so that a table or panel that scrolls does not cut it off. */
  const place = () => {
    const [b, el] = [button.current, bubble.current];
    if (!b || !el) return;
    el.style.left = el.style.top = '0px';
    const at = b.getBoundingClientRect();
    // An ancestor can be what "fixed" is measured from. Its corner is where 0, 0 has landed.
    const from = el.getBoundingClientRect();
    const [w, h] = [document.documentElement.clientWidth, window.innerHeight];
    const left = Math.max(EDGE, Math.min(at.left, w - from.width - EDGE));
    const below = at.bottom + GAP;
    const top = below + from.height + EDGE <= h ? below : Math.max(EDGE, at.top - GAP - from.height);
    el.style.left = `${left - from.left}px`;
    el.style.top = `${top - from.top}px`;
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);

  useEffect(() => {
    if (!open) return;
    // Before anything else sees it: the form or panel behind must not close with the hint.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
    };
    const press = (e: Event) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', press, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', press, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return (
    <span ref={root} className="hint" onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button
        ref={button} type="button" className="hint-button" aria-label={`About ${of.title}`} aria-expanded={open} aria-controls={id} aria-describedby={id}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
      >
        <span aria-hidden="true">?</span>
      </button>
      <span ref={bubble} id={id} className="hint-text" hidden={!open}>
        <span>{of.text}</span>
        {of.changes && <span><b>What it changes:</b> {of.changes}</span>}
        {of.more && <span>{of.more}</span>}
      </span>
    </span>
  );
}
