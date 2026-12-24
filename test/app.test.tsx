import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App, Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import { NAV, SCREENS } from '../src/webview/lib/router';

describe('App', () => {
  it.each(SCREENS)('renders the $label screen without errors', ({ id }) => {
    const label = NAV.find((n) => n.id === id || n.also?.includes(id))!.label;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.location.hash = `#/${id}`;
    const { container } = render(<App />);
    expect(screen.getAllByRole('link', { name: label, current: 'page' })[0]).toBeTruthy();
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

  it('switches screens when a nav link is clicked', () => {
    window.location.hash = '#/messages';
    render(<App />);
    fireEvent.click(screen.getAllByRole('link', { name: 'Timing' })[0]);
    expect(screen.getAllByRole('link', { name: 'Timing', current: 'page' })[0]).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).not.toBe('AirData_Status');
  });

  it('switches screens inside a webview, where the address never changes', () => {
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
    window.location.hash = '#/messages';
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('link', { name: 'Buses' }));
    expect(window.location.hash).toBe('#/messages');
    expect(screen.getByRole('link', { name: 'Buses', current: 'page' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Signals' }));
    expect(screen.getByRole('link', { name: 'Signals', current: 'page' })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('opens Messages for an unknown address', () => {
    window.location.hash = '#/nowhere';
    render(<App />);
    expect(screen.getAllByRole('link', { name: 'Messages', current: 'page' })[0]).toBeTruthy();
  });
});
