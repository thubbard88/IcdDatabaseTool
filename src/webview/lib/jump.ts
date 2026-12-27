/** Brings a part of the page to the top and gives it the focus, for the links under a title. The first of the IDs that is on the page. */
export function jumpTo(...ids: string[]): void {
  const el = ids.map((id) => document.getElementById(id)).find(Boolean);
  el?.scrollIntoView?.({ block: 'start' });
  el?.focus({ preventScroll: true });
}
