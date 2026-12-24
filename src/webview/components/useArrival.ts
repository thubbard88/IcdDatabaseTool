import { useEffect, useRef, type RefObject } from 'react';
import type { Target } from '../lib/router';

/**
 * Brings the part of a screen that a link asked for into view, each time one does. It gets the focus too, unless that
 * is somewhere else in the editor, as when the link came from the side bar.
 */
export function useArrival<T extends HTMLElement>(target: Target | undefined, asked: boolean): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!asked) return;
    ref.current?.scrollIntoView?.({ block: 'center' });
    if (document.hasFocus()) ref.current?.focus({ preventScroll: true });
  }, [target, asked]);
  return ref;
}
