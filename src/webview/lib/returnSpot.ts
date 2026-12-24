/**
 * Where the reader is on a page: how far it is scrolled and what has the
 * keyboard. Taken when a page is left and put back on Back or Forward.
 *
 * It finds a thing again by its row, `data-place`, which is made of permanent
 * IDs, and then by what it is called. What is gone is not replaced by a
 * neighbour. A box that scrolls by itself is kept when it has `data-scroll`.
 */

export interface Spot {
  y: number;
  scrolled: { name: string; left: number; top: number }[];
  focus?: { place?: string; tag: string; name: string; /** Among those of the same name. */ nth: number; /** Among all in its row, should it be called something else by now. */ index: number };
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

export function capture(): Spot {
  const el = lastFocus();
  const row = el?.closest<HTMLElement>('[data-place]');
  let focus: Spot['focus'];
  if (el) {
    const tag = el.tagName.toLowerCase();
    const name = nameOf(el);
    const alike = row === el ? [] : candidates(row?.dataset.place, tag);
    focus = { place: row?.dataset.place, tag: row === el ? '' : tag, name, nth: alike.filter((x) => nameOf(x) === name).indexOf(el), index: alike.indexOf(el) };
  }
  return {
    y: window.scrollY,
    scrolled: [...document.querySelectorAll<HTMLElement>('[data-scroll]')].map((x) => ({ name: x.dataset.scroll!, left: x.scrollLeft, top: x.scrollTop })),
    focus,
  };
}

const rowAt = (place: string) => find('[data-place]', (x) => x.dataset.place === place);

function candidates(place: string | undefined, tag: string): HTMLElement[] {
  const roots = place === undefined ? [...document.querySelectorAll<HTMLElement>(PAGE)] : [rowAt(place)].filter((x) => !!x);
  return roots.flatMap((x) => [...x.querySelectorAll<HTMLElement>(tag)]);
}

/** Puts the page back as it was. False when what had the keyboard is not on it, or not yet. */
export function restore({ y, scrolled, focus }: Spot): boolean {
  let el: HTMLElement | undefined;
  if (focus) {
    if (focus.tag === '') el = rowAt(focus.place!);
    else {
      const all = candidates(focus.place, focus.tag);
      el = all.filter((x) => nameOf(x) === focus.name)[focus.nth] ?? (focus.place === undefined ? undefined : all[focus.index]);
    }
    el?.focus({ preventScroll: true });
  }
  for (const s of scrolled) {
    const box = find('[data-scroll]', (x) => x.dataset.scroll === s.name);
    if (box) { box.scrollLeft = s.left; box.scrollTop = s.top; }
  }
  window.scrollTo?.(0, y);
  return !focus || !!el;
}

/** Set while what had the keyboard is not drawn yet. */
let waiting: Spot | undefined;

export function arrived(spot: Spot): void {
  waiting = restore(spot) ? undefined : spot;
}

/** For a part of a page that is drawn later than the rest: tries once more, unless the reader has moved on by themselves. */
export function drawnLate(): void {
  const spot = waiting;
  waiting = undefined;
  if (spot && !document.activeElement?.closest(PAGE)) restore(spot);
}
