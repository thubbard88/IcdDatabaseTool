import { useEffect, useRef, type RefObject } from 'react';
import type { Target } from '../../core/places';

/** How long after a link the panel may still be on its way to the front. */
const SOON = 1000;

/** Ends the watch of the link before, which a newer one takes the place of. */
let before = () => {};

/**
 * Gives an element the focus, unless that stays somewhere else in the editor, as when a link came from the side bar.
 * After a command from the Command Palette the panel gets the focus just after it is told what to show, so that is waited for.
 * The editor can also give the panel the focus a second time, just after the element has it. That takes the focus from the
 * element and leaves it on the page as a whole, so it is given again then.
 */
export function focusHere(el: HTMLElement | null | undefined): () => void {
  if (!el) return () => {};
  before();
  const take = () => el.focus({ preventScroll: true });
  let taken = document.hasFocus();
  if (taken) take();
  const back = () => {
    // Only the first time from anywhere. After that, what was chosen on the page since then keeps it.
    if (!taken || !document.activeElement || document.activeElement === document.body) take();
    taken = true;
  };
  // Kept here, as the page can be gone when the time is up.
  const page = window;
  const stop = () => { page.removeEventListener('focus', back); clearTimeout(timer); };
  const timer = setTimeout(stop, SOON);
  page.addEventListener('focus', back);
  return (before = stop);
}

/** Brings the part of a screen that a link asked for into view, each time one does, and moves the focus there. */
export function useArrival<T extends HTMLElement>(target: Target | undefined, asked: boolean): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!asked) return;
    ref.current?.scrollIntoView?.({ block: 'center' });
    return focusHere(ref.current);
  }, [target, asked]);
  return ref;
}
