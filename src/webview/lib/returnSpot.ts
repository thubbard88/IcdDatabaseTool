import { useSyncExternalStore } from 'react';

/**
 * Where the reader is on a page: how far it is scrolled and what has the
 * keyboard. Taken when a page is left and put back on Back or Forward.
 *
 * It finds a thing again by its row, `data-place`, which is made of permanent
 * IDs, or else by the heading of its table row, and then by what it is called.
 * Where the row is gone, the keyboard goes to the nearest row that is left, and
 * the page says so. A box that scrolls by itself is kept when it has
 * `data-scroll`.
 */

export interface Spot {
  y: number;
  scrolled: { name: string; left: number; top: number }[];
  focus?: { place?: string; /** Rows around it, the nearest first. */ near?: string[]; tag: string; name: string; /** Among those of the same name. */ nth: number; /** Among all in its row, should it be called something else by now. */ index: number };
}

/** The parts of the window that belong to the page. The header stays, so it is not one. */
const PAGE = 'main, .inspector';
const nameOf = (el: Element) => el.getAttribute('aria-label') ?? (/^(A|BUTTON|SUMMARY)$/.test(el.tagName) ? (el.textContent ?? '').trim() : '');
const find = <T extends HTMLElement>(css: string, test: (el: T) => boolean) => [...document.querySelectorAll<T>(css)].find(test);

/** The last thing in the page that had the keyboard, as pressing Back in the header takes it away first. */
let last: WeakRef<HTMLElement> | undefined;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLElement;
    if (el.closest?.(PAGE)) last = new WeakRef(el);
  });
}
/** What had the keyboard in the page last, while it is still there. */
export function lastFocus(): HTMLElement | undefined {
  const el = last?.deref();
  return el?.isConnected ? el : undefined;
}

/** A row is known by its `data-place`, or else by its heading. */
const ROW = '[data-place], tbody tr';
function keyOf(row: HTMLElement | null | undefined): string | undefined {
  if (!row) return undefined;
  if (row.dataset.place !== undefined) return row.dataset.place;
  const head = row.querySelector(':scope > th[scope="row"]')?.textContent;
  return head ? `tr:${head}` : undefined;
}
/** How many rows on each side are remembered, in case the row itself goes. */
const NEAR = 10;
/** The rows around one, the nearest first. None in a table that draws only the rows in sight, where one can be missing and still be there. */
function nearOf(row: HTMLElement): string[] {
  const box = row.closest('table') ?? row.closest(PAGE);
  if (!box || box.querySelector('.bd-room, .matrix-gap')) return [];
  const rows = [...box.querySelectorAll<HTMLElement>(row.tagName === 'TR' ? 'tbody tr' : '[data-place]')];
  const at = rows.indexOf(row);
  const own = keyOf(row);
  return Array.from({ length: NEAR }, (_, i) => [rows[at + i + 1], rows[at - i - 1]]).flat()
    .flatMap((x) => { const key = keyOf(x); return key === undefined || key === own || key.startsWith(`${own}|`) ? [] : [key]; });
}

export function capture(): Spot {
  const el = lastFocus();
  const row = el?.closest<HTMLElement>(ROW);
  const place = keyOf(row);
  let focus: Spot['focus'];
  if (el) {
    const tag = el.tagName.toLowerCase();
    const name = nameOf(el);
    const whole = row === el && place !== undefined;
    const alike = whole ? [] : candidates(place, tag);
    focus = { place, near: place === undefined ? undefined : nearOf(row!), tag: whole ? '' : tag, name, nth: alike.filter((x) => nameOf(x) === name).indexOf(el), index: alike.indexOf(el) };
  }
  return {
    y: window.scrollY,
    scrolled: [...document.querySelectorAll<HTMLElement>('[data-scroll]')].map((x) => ({ name: x.dataset.scroll!, left: x.scrollLeft, top: x.scrollTop })),
    focus,
  };
}

const rowAt = (place: string) => (place.startsWith('tr:')
  ? find(PAGE.split(', ').map((x) => `${x} tbody tr:not([data-place])`).join(', '), (x) => keyOf(x) === place)
  : find('[data-place]', (x) => x.dataset.place === place));

function candidates(place: string | undefined, tag: string): HTMLElement[] {
  const roots = place === undefined ? [...document.querySelectorAll<HTMLElement>(PAGE)] : [rowAt(place)].filter((x) => !!x);
  return roots.flatMap((x) => [...x.querySelectorAll<HTMLElement>(tag)]);
}

type Focus = NonNullable<Spot['focus']>;
const same = ({ place, tag, name, nth, index }: Focus): HTMLElement | undefined => {
  if (tag === '') return rowAt(place!);
  const all = candidates(place, tag);
  return all.filter((x) => nameOf(x) === name)[nth] ?? (place === undefined ? undefined : all[index]);
};

/** The same thing in the nearest row that is left, or else that row, or the first thing in it that takes the keyboard. */
function nearest({ near, tag, name, index }: Focus): HTMLElement | undefined {
  for (const key of near ?? []) {
    const row = rowAt(key);
    if (!row) continue;
    const all = tag ? [...row.querySelectorAll<HTMLElement>(tag)] : [];
    const el = all.find((x) => nameOf(x) === name) ?? all[index] ?? (row.tabIndex >= -1 && row.hasAttribute('tabindex') ? row : row.querySelector<HTMLElement>('input, select, button, a[href], [tabindex]'));
    if (el) return el;
  }
  return undefined;
}

/** What is in a part that was folded out is not reached while that is folded in. */
function unfold(el: HTMLElement) {
  for (let box = el.parentElement?.closest('details'); box; box = box.parentElement?.closest('details')) box.open = true;
}

/** Puts the page back as it was. `gone`: the row is not there any more, so the nearest one has the keyboard. `missing`: neither, as yet. */
export function restore({ y, scrolled, focus }: Spot): 'back' | 'gone' | 'missing' {
  let el: HTMLElement | undefined;
  let gone = false;
  if (focus) {
    el = same(focus);
    if (!el && focus.place !== undefined && !rowAt(focus.place)) {
      el = nearest(focus);
      gone = !!el;
    }
    if (el) unfold(el);
    el?.focus({ preventScroll: true });
  }
  for (const s of scrolled) {
    const box = find('[data-scroll]', (x) => x.dataset.scroll === s.name);
    if (box) { box.scrollLeft = s.left; box.scrollTop = s.top; }
  }
  window.scrollTo?.(0, y);
  if (gone) el!.scrollIntoView?.({ block: 'nearest' });
  return !focus || el ? (gone ? 'gone' : 'back') : 'missing';
}

/** The one line that says what became of what was come back to. */
let said: string | undefined;
/** For the next arrival, when it is known before that what has gone. */
let coming: string | undefined;
const listeners = new Set<() => void>();
function say(text: string | undefined) {
  if (said === text) return;
  said = text;
  listeners.forEach((l) => l());
}
export const useGoneLine = () => useSyncExternalStore((l) => { listeners.add(l); return () => void listeners.delete(l); }, () => said);
export const goneNext = (text: string) => { coming = text; };
export const ROW_GONE = 'The row you were on is not in this list any more. The nearest one has the focus.';

/** Set while what had the keyboard is not drawn yet. */
let waiting: Spot | undefined;

function put(spot: Spot): boolean {
  const how = restore(spot);
  // A screen that says it itself has `data-gone` on that line.
  if (how === 'gone' && !said && !document.querySelector('main [data-gone]')) say(ROW_GONE);
  return how !== 'missing';
}

/** For every page that is opened: `spot` where it was come back to. */
export function arrived(spot: Spot | undefined): void {
  say(coming);
  coming = undefined;
  waiting = spot && !put(spot) ? spot : undefined;
}

/** For a part of a page that is drawn later than the rest: tries once more, unless the reader has moved on by themselves. */
export function drawnLate(): void {
  const spot = waiting;
  waiting = undefined;
  if (spot && !document.activeElement?.closest(PAGE)) put(spot);
}
