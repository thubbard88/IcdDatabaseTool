import { useEffect, useRef } from 'react';
import type { Column } from '../../../core/bindings/columns';
import { conversionText, type Made } from '../../../core/bindings/fill';

/** What the parts of Fill many share. */

/** Names that were typed or pasted in Fill many, for whoever closes it: `leaving` asks first. */
export const FILLING = 'fill-many';

export type FillOf = { column: Column; device: string; onDone: (said?: string) => void };

export const what = (x: Made) => [x.type, x.unit, x.conversion && conversionText(x.conversion)].filter(Boolean).join(', ');

/** Brings what was asked for into view. */
export function useShown<T extends HTMLElement>() {
  const box = useRef<T>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
    // Not while the endpoint is chosen: going through them by keyboard would end at the first.
    if (!document.activeElement?.closest('.bd-fill-for')) box.current?.focus();
  }, []);
  return box;
}
