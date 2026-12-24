import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/webview/App';
import { SCREENS } from '../src/webview/lib/router';

describe('App', () => {
  it.each(SCREENS)('renders the $label screen without errors', ({ id, label }) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.location.hash = `#/${id}`;
    const { container } = render(<App />);
    expect(screen.getByRole('link', { name: label, current: 'page' })).toBeTruthy();
    expect(container.querySelector('h1')).not.toBeNull();
    expect(errors.mock.calls).toEqual([]);
    errors.mockRestore();
  });

  it('follows the URL', () => {
    window.location.hash = '#/signals';
    render(<App />);
    act(() => {
      window.location.hash = '#/buses/A429-TX3';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('link', { name: 'Buses', current: 'page' })).toBeTruthy();
  });

  it('opens Messages for an unknown address', () => {
    window.location.hash = '#/nowhere';
    render(<App />);
    expect(screen.getByRole('link', { name: 'Messages', current: 'page' })).toBeTruthy();
  });
});
