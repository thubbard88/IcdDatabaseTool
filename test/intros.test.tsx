import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/webview/App';
import { PageHead } from '../src/webview/components/ui';
import { endVisit } from '../src/webview/lib/intros';
import { openScreen } from './bar';

const TEXT = 'What the screen is for. How it is used.';
const head = (title: string, lede = TEXT) => render(<PageHead title={title} lede={lede} />);
const more = () => screen.getByRole('button', { name: /^(More|Less) about this screen$/ });
const rest = () => screen.getByText('How it is used.');
/** Draws the screen, leaves it, and draws it again. */
const again = (title: string) => { cleanup(); endVisit(); return head(title); };

beforeEach(() => { localStorage.clear(); endVisit(); });
afterEach(() => vi.restoreAllMocks());

describe('the introduction of a screen', () => {
  it('is whole on the first visit, and folded to its first sentence after that', () => {
    head('First');
    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(rest().hidden).toBe(false);
    again('First');
    expect(more().getAttribute('aria-expanded')).toBe('false');
    expect(rest().hidden).toBe(true);
    expect(screen.getByText(/What the screen is for\./)).toBeTruthy();
    fireEvent.click(more());
    expect(rest().hidden).toBe(false);
    // Opened by hand, it is folded on the next visit again.
    again('First');
    expect(rest().hidden).toBe(true);
  });

  it('is remembered for each screen by itself', () => {
    head('Second');
    again('Third');
    expect(rest().hidden).toBe(false);
  });

  it('stays as it is while the visit lasts, though the heading is drawn anew', () => {
    head('Fourth');
    cleanup();
    head('Fourth');
    expect(rest().hidden).toBe(false);
  });

  it('has no button when it is one sentence', () => {
    head('Fifth', 'Only one sentence, e.g. this one.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is remembered until the workbench closes when storage fails', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('no'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('no'); });
    head('Sixth');
    expect(rest().hidden).toBe(false);
    again('Sixth');
    expect(rest().hidden).toBe(true);
  });

  it('is shown whole on the page of one LRU, where its first sentence is only the title of the device', () => {
    window.location.hash = '#/devices/FCC-A';
    render(<App />);
    expect(screen.getByText(/What it is connected to, its ports/).hidden).toBe(false);
    expect(screen.queryByRole('button', { name: 'More about this screen' })).toBeNull();
  });

  it('folds when its screen is left', () => {
    window.location.hash = '#/buses';
    render(<App />);
    expect(more().getAttribute('aria-expanded')).toBe('true');
    openScreen('Timing');
    openScreen('Connections');
    expect(more().getAttribute('aria-expanded')).toBe('false');
  });
});
