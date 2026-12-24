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
  owner: string;
  view: DelayView;
  place?: Place;
}

let kept: Kept | undefined;

/** For tests: a fresh start, as when the window is opened. */
export const forgetDelayView = () => { kept = undefined; };

function keptFor(owner: string): Kept {
  if (kept?.owner !== owner) kept = { owner, view: DEFAULT_VIEW };
  return kept;
}

/** Names the data folder and its opening. Use it as the key of the component that calls useDelayView. */
export function useViewOwner(): string {
  const { session, source } = useProject();
  return JSON.stringify([session, source.folder]);
}

export function useDelayView(owner: string): [DelayView, (change: (v: DelayView) => DelayView) => void] {
  const [view, draw] = useState(() => keptFor(owner).view);
  const change = useCallback((next: (v: DelayView) => DelayView) => {
    const k = keptFor(owner);
    k.view = next(k.view);
    draw(k.view);
  }, [owner]);
  return [view, change];
}

const linksIn = (row: Element | null | undefined) => [...(row?.querySelectorAll<HTMLElement>('a') ?? [])];

/** Puts scroll and focus back on the link that was followed. Returns the handler that notes it; attach it to onClickCapture. */
export function useReturnPlace(owner: string, root: RefObject<HTMLElement | null>): (e: MouseEvent) => void {
  const { param, target } = useRoute();
  const route = JSON.stringify([param, target]);
  useLayoutEffect(() => {
    const k = keptFor(owner);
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
    keptFor(owner).place = { row: row?.dataset.place, index: linksIn(row).indexOf(link), top: link.getBoundingClientRect().top, scroll: window.scrollY, route };
  };
}
