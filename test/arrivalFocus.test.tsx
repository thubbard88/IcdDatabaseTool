import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusHere } from '../src/webview/components/useArrival';

/** The focus that a link gives to a part of the page (#357). */

const make = () => {
  const el = document.body.appendChild(document.createElement('button'));
  return el;
};
/** What the webview of VS Code does when the panel is given the focus again: the focus leaves the page and comes back to it as a whole. */
const focusedAgain = () => {
  (document.activeElement as HTMLElement | null)?.blur();
  window.dispatchEvent(new FocusEvent('blur'));
  window.dispatchEvent(new FocusEvent('focus'));
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('a part that a link asked for', () => {
  it('keeps the focus when the editor gives the panel the focus a second time', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const row = make();
    focusHere(row);
    expect(document.activeElement).toBe(row);
    focusedAgain();
    expect(document.activeElement).toBe(row);
  });

  it('has it after the panel came to the front, and after a second time', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const row = make();
    focusHere(row);
    expect(document.activeElement).toBe(document.body);
    window.dispatchEvent(new FocusEvent('focus'));
    expect(document.activeElement).toBe(row);
    focusedAgain();
    expect(document.activeElement).toBe(row);
  });

  it('leaves the focus where it was put since', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const [row, other] = [make(), make()];
    focusHere(row);
    other.focus();
    window.dispatchEvent(new FocusEvent('focus'));
    expect(document.activeElement).toBe(other);
  });

  it('does not take the focus later, when the window is come back to', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const row = make();
    focusHere(row);
    vi.advanceTimersByTime(1000);
    focusedAgain();
    expect(document.activeElement).toBe(document.body);
  });

  it('gives way to the part of the next link', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const [first, next] = [make(), make()];
    focusHere(first);
    focusHere(next);
    focusedAgain();
    expect(document.activeElement).toBe(next);
  });
});
