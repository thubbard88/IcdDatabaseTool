/**
 * Scrolls a table or drawing that is wider than its box sideways, so that what
 * Tab reached is seen whole. The browser leaves it where it is as soon as any
 * part shows. A click never moves what is under the pointer.
 */

/** Room for the ring around it. */
const RING = 6;

/** How far a box has to scroll to show an item that is narrower than it. */
export function shiftFor(box: { left: number; right: number }, item: { left: number; right: number }): number {
  const [before, after] = [item.left - RING - box.left, item.right + RING - box.right];
  return before < 0 ? before : after > 0 ? Math.min(after, before) : 0;
}

const scrolls = (el: Element) => el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX);

/** Until the function it returns is called. */
export function keepFocusInView(): () => void {
  const show = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    if (!el.matches?.(':focus-visible')) return;
    let box = el.parentElement;
    while (box && !scrolls(box)) box = box.parentElement;
    if (!box || box === document.documentElement || box === document.body) return;
    const at = box.getBoundingClientRect();
    const left = at.left + box.clientLeft;
    const item = el.getBoundingClientRect();
    // A row fills the width of its table, so its start is as good as any part.
    if (item.width >= box.clientWidth) return;
    const by = shiftFor({ left, right: left + box.clientWidth }, item);
    if (by) box.scrollLeft += by;
  };
  document.addEventListener('focusin', show);
  return () => document.removeEventListener('focusin', show);
}
