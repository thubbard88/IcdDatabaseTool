// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { focusHere } from '../src/webview/components/useArrival';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('ends its watch of the focus without a word when the page is gone before the time is up', () => {
  vi.useFakeTimers();
  const el = document.body.appendChild(document.createElement('button'));
  const ended = vi.spyOn(window, 'removeEventListener');
  focusHere(el);
  vi.stubGlobal('window', undefined);
  expect(() => vi.advanceTimersByTime(2000)).not.toThrow();
  expect(ended).toHaveBeenCalledWith('focus', expect.any(Function));
});
