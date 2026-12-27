import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { enterPanel, NARROW, setPanel } from '../../lib/panel';
import { cameBack, keepView } from '../../lib/router';
import type { ScreenId } from '../../../core/places';
import { useView } from '../../lib/useView';

/** Whether the panel is open over the page, in a narrow editor. */
export const drawerKey = (screen: ScreenId) => `${screen}/drawer`;
/** `data-place` of the row chosen last, as one record can have several rows. */
export const placeKey = (screen: ScreenId) => `${screen}/place`;

/** Shows the panel of a screen with the keyboard in it. */
export function openPanel(screen: ScreenId): void {
  setPanel({ collapsed: false });
  keepView(drawerKey(screen), true);
  enterPanel();
}

const rowOf = (el: EventTarget) => (el as Element).closest<HTMLElement>('[data-record]');

/** For a screen whose rows are not all drawn: brings the selected one into view with the keyboard on it. False when it is not listed. */
let ownRow: (() => boolean) | undefined;
export function useOwnRow(focus: () => boolean): void {
  useLayoutEffect(() => {
    ownRow = focus;
    return () => { if (ownRow === focus) ownRow = undefined; };
  });
}

/** Gives the keyboard to the row of the selected record: the one it was chosen in, or else the first. */
export function focusRow(screen: ScreenId, record: string, place: string | undefined): boolean {
  if (ownRow) return ownRow();
  const rows = [...document.querySelectorAll<HTMLElement>('main [data-record]')].filter((x) => x.dataset.record === record);
  const row = rows.find((x) => x.dataset.place === place) ?? rows[0];
  row?.focus();
  return !!row;
}

/**
 * Choosing a record in a list for the panel beside it. A click on a row, or the
 * arrow keys, selects. Enter goes on into the panel and Escape there comes
 * back. Links and buttons in a row keep doing what they do.
 *
 * Put `list` on the element around the rows and rowProps() on each of them. One
 * row takes Tab, so that a long list is one stop.
 */
export function useRows({ screen, selected, places, onSelect }: {
  screen: ScreenId;
  selected?: string;
  /** Of each row in the order shown, `data-place` and the ID of its record. */
  places: readonly (readonly [place: string, record: string])[];
  /** With its place, where a record has several that differ. */
  onSelect: (record: string | undefined, place?: string) => void;
}) {
  const [last, setLast] = useView<string | undefined>(placeKey(screen), undefined);
  const tab = (places.find(([place, record]) => place === last && (selected === undefined || record === selected)) ?? places.find(([, record]) => record === selected) ?? places[0])?.[0];
  const act = useRef({ onSelect, setLast });
  useEffect(() => { act.current = { onSelect, setLast }; });

  // A record chosen elsewhere, by a link or in the panel, is brought into view. One chosen here is, and one come back to is where it was.
  const chose = useRef<string>(undefined);
  const due = useRef<string>(undefined);
  const listed = selected !== undefined && places.some(([, record]) => record === selected);
  useEffect(() => {
    due.current = selected === chose.current || cameBack() ? undefined : selected;
    chose.current = undefined;
  }, [selected]);
  useEffect(() => {
    if (!listed || due.current !== selected) return;
    due.current = undefined;
    [...document.querySelectorAll<HTMLElement>('main [data-record]')].find((x) => x.dataset.record === selected)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected, listed]);

  const choose = useCallback((row: HTMLElement) => {
    chose.current = row.dataset.record;
    act.current.setLast(row.dataset.place);
    act.current.onSelect(row.dataset.record, row.dataset.place);
  }, []);
  const onClick = useCallback((e: MouseEvent<HTMLElement>) => {
    const row = rowOf(e.target);
    if (!row || (e.target as Element).closest('a, button, input, select, textarea, label')) return;
    // Text marked to be copied is no choice.
    if (window.getSelection()?.toString()) return;
    choose(row);
    if (window.innerWidth < NARROW) openPanel(screen);
  }, [choose, screen]);
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    const row = rowOf(e.target);
    if (!row || e.target !== row || e.metaKey || e.ctrlKey || e.altKey) return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-record]')];
    const at = rows.indexOf(row);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      if (!rows[to]) return;
      rows[to].focus();
      choose(rows[to]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(row);
      if (e.key === 'Enter') openPanel(screen);
    } else if (e.key === 'Escape') act.current.onSelect(undefined);
  }, [choose, screen]);
  return { list: { onClick, onKeyDown }, tab };
}

/** For each row. Plain values, so that a memoized row is drawn again only when it is the one that changed. */
export const rowProps = (record: string, place: string, selected: boolean, tab: boolean) => ({
  'data-record': record, 'data-place': place, tabIndex: tab ? 0 : -1, className: `pick-row${selected ? ' selected' : ''}`, 'aria-current': selected || undefined,
} as const);
