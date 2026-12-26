/** The page under the bars, where "Skip to content" and a choice in the search box lead. */
export const CONTENT = 'content';
export const toContent = () => document.getElementById(CONTENT)?.focus();

/**
 * A link inside a page goes with its page, and the focus falls to the body, so that the keyboard would start at the top again.
 * It goes to the title of the new page then. Where the screen or the bars still hold the focus, it stays. The page does not move.
 */
export function focusTitle(): void {
  const at = document.activeElement;
  if (at && at !== document.body) return;
  const page = document.getElementById(CONTENT);
  const title = page?.querySelector<HTMLElement>('h1');
  if (title) title.tabIndex = -1;
  (title ?? page)?.focus({ preventScroll: true });
}
