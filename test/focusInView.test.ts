import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepFocusInView, shiftFor } from '../src/webview/lib/focusInView';

/* A drawing or a table wider than its box: what Tab reaches is shown whole. Found with #142 in a narrow editor. */

const box = { left: 100, right: 500 };
it.each([
  ['inside', 200, 300, 0], ['cut off on the left', 60, 160, -46], ['cut off on the right', 450, 550, 56],
  ['out of sight on the right', 700, 800, 306], ['nearly as wide as the box: its start is kept', 110, 505, 4],
])('%s', (_n, left, right, by) => expect(shiftFor(box, { left, right })).toBe(by));

let stop: () => void;
beforeEach(() => { stop = keepFocusInView(); });
afterEach(() => { stop(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

function page(visible: boolean) {
  document.body.innerHTML = '<div style="overflow-x: auto"><button>A</button></div>';
  const [scroller, button] = [document.querySelector('div')!, document.querySelector('button')!];
  Object.defineProperties(scroller, { scrollWidth: { value: 900 }, clientWidth: { value: 400 } });
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ left: 100, right: 500, width: 400 } as DOMRect);
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 480, right: 580, width: 100 } as DOMRect);
  const matches = button.matches.bind(button);
  vi.spyOn(button, 'matches').mockImplementation((css: string) => (css === ':focus-visible' ? visible : matches(css)));
  button.focus();
  return scroller.scrollLeft;
}
it('scrolls for the keyboard, and not for a click', () => {
  expect(page(true)).toBe(86);
  expect(page(false)).toBe(0);
});
