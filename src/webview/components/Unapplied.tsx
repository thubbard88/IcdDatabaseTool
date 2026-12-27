import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { focusTitle } from '../lib/content';
import { guideAt } from '../lib/guided/session';
import { answer, inPanel, opened, useQuestion } from '../lib/openEdits';
import { useRoute } from '../lib/router';
import { list } from '../../core/routing';
import { Unfinished } from './inspector/unfinished';

/**
 * For a form with an Apply or Save button of its own: while something in it is
 * changed, leaving it asks. A guided step keeps its draft, so there nothing is
 * asked, and the properties panel keeps its forms over a visit to another page,
 * so there only a button that closes the form asks.
 */
export function useUnapplied(key: string, name: string, changed: boolean, drop?: () => void): void {
  const dropped = useRef(drop);
  dropped.current = drop;
  const kept = useContext(Unfinished) !== undefined;
  const guided = guideAt(useRoute()) !== undefined;
  const on = changed && !guided;
  const at = kept ? inPanel(key) : key;
  useLayoutEffect(() => (on ? opened({ key: at, name, drop: () => dropped.current?.() }) : undefined), [on, at, name]);
}

/** Whether what is typed differs from what the form opened with. Undefined while it is closed; `about` tells which record it is open for. */
export function useChanged(typed: unknown, about?: string): boolean {
  const now = JSON.stringify(typed);
  const [first, setFirst] = useState({ now, about });
  if (typed === undefined ? first.now !== undefined : first.now === undefined || first.about !== about) setFirst({ now, about });
  return first.now !== undefined && now !== undefined && first.about === about && now !== first.now;
}

/** Whether any of the boxes typed in holds something else than what is stored. */
export const differs = <D extends object>(typed: Partial<D>, stored: D): boolean => (Object.keys(typed) as (keyof D)[]).some((k) => typed[k] !== stored[k]);

/** Asks before values that are not applied are lost. */
export function AskLeave() {
  const about = useQuestion();
  return about && <Question names={[...new Set(about.map((x) => x.name))]} />;
}

function Question({ names }: { names: string[] }) {
  const box = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.showModal?.();
    keep.current?.focus();
    // Where what asked is gone, the title of the page takes the focus, once the page is drawn.
    return () => { if (back?.isConnected) back.focus(); setTimeout(focusTitle); };
  }, []);
  return (
    <dialog
      ref={box} role="alertdialog" open={'showModal' in HTMLDialogElement.prototype ? undefined : true}
      className="shared-ask ask-leave" aria-labelledby="ask-leave" aria-describedby="ask-leave-of" onCancel={(e) => { e.preventDefault(); answer(false); }}
    >
      <div className="stack">
        <h3 id="ask-leave">Discard the edits?</h3>
        <p id="ask-leave-of">What you entered in {list(names.map((x) => `“${x}”`))} is not applied and would be lost.</p>
        <div className="row">
          <button type="button" className="btn danger" onClick={() => answer(true)}>Discard the edits</button>
          <button ref={keep} type="button" className="btn" onClick={() => answer(false)}>Keep editing</button>
        </div>
      </div>
    </dialog>
  );
}
