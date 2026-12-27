import { useCallback, useEffect, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { enterPanel, NARROW, setPanel } from '../../lib/panel';
import { cameBack, keepView } from '../../lib/router';
import type { ScreenId } from '../../../core/places';
import { useView } from '../../lib/useView';
import { between, toggled } from '../../lib/bulk/picks';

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
export function useRows({ screen, selected, places, onSelect, picks, onPick }: {
  screen: ScreenId;
  selected?: string;
  /** Of each row in the order shown, `data-place` and the ID of its record. */
  places: readonly (readonly [place: string, record: string])[];
  /** With its place, where a record has several that differ. */
  onSelect: (record: string | undefined, place?: string) => void;
  /** Where several rows can be selected for one edit: those that are, and what to do with a new choice of them. Shift takes all rows up to one, Ctrl or Cmd one more. */
  picks?: ReadonlySet<string>;
  onPick?: (picks: ReadonlySet<string>) => void;
}) {
  const [last, setLast] = useView<string | undefined>(placeKey(screen), undefined);
  const tab = (places.find(([place, record]) => place === last && (selected === undefined || record === selected)) ?? places.find(([, record]) => record === selected) ?? places[0])?.[0];
  const act = useRef({ onSelect, setLast, places, tab, selected, picks, onPick });
  useEffect(() => { act.current = { onSelect, setLast, places, tab, selected, picks, onPick }; });
  /** The row that Shift goes on from, and what was selected besides it then. */
  const anchor = useRef<{ place?: string; base: ReadonlySet<string> }>({ base: new Set() });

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
    anchor.current = { place: row.dataset.place, base: new Set() };
    if (act.current.picks?.size) act.current.onPick?.(new Set());
  }, []);
  const upTo = useCallback((row: HTMLElement) => {
    const { places: all, tab: first, onPick: pick } = act.current;
    pick?.(new Set([...anchor.current.base, ...between(all, anchor.current.place ?? first, row.dataset.place!)]));
  }, []);
  const oneMore = useCallback((row: HTMLElement) => {
    const { picks: had, selected: one, onPick: pick } = act.current;
    // The first one joins the row that is selected already.
    const next = toggled(had?.size ? had : new Set(one === undefined || one === row.dataset.record ? [] : [one]), row.dataset.record!);
    anchor.current = { place: row.dataset.place, base: next };
    pick?.(next);
  }, []);
  const onClick = useCallback((e: MouseEvent<HTMLElement>) => {
    const row = rowOf(e.target);
    if (!row || (e.target as Element).closest('a, button, input, select, textarea, label')) return;
    if (act.current.onPick && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      row.focus({ preventScroll: true });
      return e.shiftKey ? upTo(row) : oneMore(row);
    }
    // Text marked to be copied is no choice.
    if (window.getSelection()?.toString()) return;
    choose(row);
    if (window.innerWidth < NARROW) openPanel(screen);
  }, [choose, upTo, oneMore, screen]);
  // Shift with a click would mark the text up to there.
  const onMouseDown = useCallback((e: MouseEvent<HTMLElement>) => { if (act.current.onPick && e.shiftKey && rowOf(e.target) && !(e.target as Element).closest('a, button, input, select, textarea, label')) e.preventDefault(); }, []);
  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    const row = rowOf(e.target);
    if (!row || e.target !== row || e.altKey) return;
    if (e.metaKey || e.ctrlKey) {
      if (!act.current.onPick || e.shiftKey) return;
      if (e.key === ' ') { e.preventDefault(); oneMore(row); }
      if (e.key.toLowerCase() === 'a') { e.preventDefault(); act.current.onPick(new Set(act.current.places.map(([, record]) => record))); }
      return;
    }
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-record]')];
    const at = rows.indexOf(row);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      if (!rows[to]) return;
      rows[to].focus();
      if (e.shiftKey && act.current.onPick) upTo(rows[to]);
      else choose(rows[to]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(row);
      if (e.key === 'Enter') openPanel(screen);
    } else if (e.key === 'Escape') {
      if (act.current.picks?.size) act.current.onPick?.(new Set());
      else act.current.onSelect(undefined);
    }
  }, [choose, upTo, oneMore, screen]);
  return { list: { onClick, onMouseDown, onKeyDown }, tab };
}

/** For each row. Plain values, so that a memoized row is drawn again only when it is the one that changed. */
export const rowProps = (record: string, place: string, selected: boolean, tab: boolean, picked = false) => ({
  'data-record': record, 'data-place': place, tabIndex: tab ? 0 : -1, className: `pick-row${selected ? ' selected' : ''}${picked ? ' picked' : ''}`, 'aria-current': selected || undefined,
} as const);
