import { useCallback, useLayoutEffect, useState, type MouseEvent, type RefObject } from 'react';
import { DEFAULT_VIEW, type DelayView } from '../../lib/delayView';
import { useRoute } from '../../lib/router';
import { useProject } from '../../model/store';

/**
 * How the list of receiver delays is being looked at. It outlives the Timing
 * screen, which is unmounted while Signals or Devices is open, but it is never
 * part of the project: changing it is not an edit and cannot be undone. It
 * belongs to one opening of one data folder and is dropped with it.
 */

/** Where the reader was when a link in the list took them away. */
interface Place {
  /** data-place of the row it is in, and which of that row's links it is. A link outside the rows has none. */
  row?: string;
  index: number;
  /** Its distance from the top of the window, and the page's own scroll in case the link is gone. */
  top: number;
  scroll: number;
  /** The address of the Timing screen at that moment. */
  route: string;
}

interface Kept {
  /** useProject().opening */
  owner: object;
  view: DelayView;
  place?: Place;
}

let kept: Kept | undefined;
/** Everything on screen that shows the view, so the list and the latency report never disagree about it. */
const drawn = new Set<(v: DelayView) => void>();

function keptFor(owner: object): Kept {
  if (kept?.owner !== owner) kept = { owner, view: DEFAULT_VIEW };
  return kept;
}

export function useDelayView(): [DelayView, (change: (v: DelayView) => DelayView) => void] {
  const { opening } = useProject();
  const [, draw] = useState<DelayView>();
  useLayoutEffect(() => {
    drawn.add(draw);
    return () => { drawn.delete(draw); };
  }, []);
  const change = useCallback((next: (v: DelayView) => DelayView) => {
    const k = keptFor(opening);
    k.view = next(k.view);
    drawn.forEach((d) => d(k.view));
  }, [opening]);
  return [keptFor(opening).view, change];
}

const linksIn = (row: Element | null | undefined) => [...(row?.querySelectorAll<HTMLElement>('a') ?? [])];

/** Puts scroll and focus back on the link that was followed. Returns the handler that notes it; attach it to onClickCapture. */
export function useReturnPlace(root: RefObject<HTMLElement | null>): (e: MouseEvent) => void {
  const { opening } = useProject();
  const { param, target } = useRoute();
  const route = JSON.stringify([param, target]);
  useLayoutEffect(() => {
    const k = keptFor(opening);
    const { place } = k;
    k.place = undefined;
    // A link to one particular path wins over where the list was left.
    if (!place || (route !== place.route && (param || target))) return;
    const row = place.row ? [...(root.current?.querySelectorAll<HTMLElement>('[data-place]') ?? [])].find((el) => el.dataset.place === place.row) : undefined;
    const link = linksIn(row)[place.index];
    link?.focus({ preventScroll: true });
    window.scrollTo(0, link ? window.scrollY + link.getBoundingClientRect().top - place.top : place.scroll);
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // On the way down, because following the link scrolls the page to the top.
  return (e) => {
    const link = (e.target as Element).closest<HTMLElement>('a');
    if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const row = link.closest<HTMLElement>('[data-place]');
    keptFor(opening).place = { row: row?.dataset.place, index: linksIn(row).indexOf(link), top: link.getBoundingClientRect().top, scroll: window.scrollY, route };
  };
}
