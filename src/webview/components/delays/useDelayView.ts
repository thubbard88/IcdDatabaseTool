import { useCallback, useLayoutEffect, useState, type MouseEvent, type RefObject } from 'react';
import { DEFAULT_VIEW, type DelayView } from '../../../core/delayView';
import type { DelayPart } from '../../../core/delayModel';
import { keepView, useRoute, viewOf } from '../../lib/router';
import { useView } from '../../lib/useView';
import type { PathRef } from '../../../core/timingSelection';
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

/** What the rest of the Timing screen shows: the path, the tab and the terms that are open. */
export interface Shown {
  path?: PathRef;
  tab: TimingTab;
  terms: ReadonlySet<DelayPart>;
}

export const TIMING_TABS = [
  { id: 'latency', label: 'End-to-end delay' },
  { id: 'bus', label: 'Bus utilization' },
  { id: 'sampling', label: 'Sampling error' },
  { id: 'quantization', label: 'Quantization error' },
  { id: 'rates', label: 'Rate optimization' },
] as const;
export type TimingTab = (typeof TIMING_TABS)[number]['id'];

interface Kept {
  /** useProject().opening */
  owner: object;
  place?: Place;
  shown: Shown;
}

let kept: Kept | undefined;

function keptFor(owner: object): Kept {
  if (kept?.owner !== owner) kept = { owner, shown: { tab: 'latency', terms: new Set() } };
  return kept;
}

/** The view of the list, which the history keeps for each place in it. The list and the latency report share it. */
const VIEW = 'timing/view';
export function useDelayView(): [DelayView, (change: (v: DelayView) => DelayView) => void] {
  const [view] = useView<DelayView>(VIEW, DEFAULT_VIEW);
  const change = useCallback((next: (v: DelayView) => DelayView) => keepView(VIEW, next(viewOf<DelayView>(VIEW) ?? DEFAULT_VIEW)), []);
  return [view, change];
}

/**
 * What the Timing screen showed when it was left, and whether this visit is a
 * return to it: by the navigation, or by the address it was left from. Any
 * other link names what it wants to show.
 */
export function useShown(): { shown: Shown; returning: boolean; keep: (change: Partial<Shown>) => void } {
  const { opening } = useProject();
  const { param, target } = useRoute();
  const [first] = useState(() => {
    const k = keptFor(opening);
    const names = !!(param || target?.realization || target?.frame || target?.signal || target?.receiver);
    return { shown: k.shown, returning: !names || k.place?.route === JSON.stringify([param, target]) };
  });
  const keep = useCallback((change: Partial<Shown>) => { const k = keptFor(opening); k.shown = { ...k.shown, ...change }; }, [opening]);
  return { ...first, keep };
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
    // The list can scroll by itself.
    link?.scrollIntoView?.({ block: 'nearest' });
    window.scrollTo(0, link ? window.scrollY + link.getBoundingClientRect().top - place.top : place.scroll);
    // Only on arrival.
  }, []);
  // On the way down, because following the link scrolls the page to the top.
  return (e) => {
    const link = (e.target as Element).closest<HTMLElement>('a');
    if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const row = link.closest<HTMLElement>('[data-place]');
    keptFor(opening).place = { row: row?.dataset.place, index: linksIn(row).indexOf(link), top: link.getBoundingClientRect().top, scroll: window.scrollY, route };
  };
}
