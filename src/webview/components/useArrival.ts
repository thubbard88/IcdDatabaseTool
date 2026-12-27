import { useEffect, useRef, type RefObject } from 'react';
import type { Target } from '../../core/places';

/** How long after a link the panel may still be on its way to the front. */
const SOON = 1000;

/**
 * Gives an element the focus, unless that stays somewhere else in the editor, as when a link came from the side bar.
 * After a command from the Command Palette the panel gets the focus just after it is told what to show, so that is waited for.
 */
export function focusHere(el: HTMLElement | null | undefined): () => void {
  if (!el) return () => {};
  const take = () => el.focus({ preventScroll: true });
  if (document.hasFocus()) {
    take();
    return () => {};
  }
  const stop = () => { window.removeEventListener('focus', take); clearTimeout(timer); };
  const timer = setTimeout(stop, SOON);
  window.addEventListener('focus', take, { once: true });
  return stop;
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
