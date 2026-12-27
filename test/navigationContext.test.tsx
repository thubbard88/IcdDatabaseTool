import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { ROW_GONE } from '../src/webview/lib/returnSpot';
import type { Project } from '../src/core/model/types';

/* Issue 412: somebody who follows a finding to a receiver and then to a signal comes back to the same filtered row. */

let store: ReturnType<typeof useProject>;
const Spy = () => { store = useProject(); return null; };
const open = (hash: string, project: Project = sampleProject()) => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.location.hash = hash;
  render(<ProjectProvider initial={project}><Spy /><Shell /></ProjectProvider>);
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** As Tab and Enter do it: the keyboard is on the thing, and Enter on a link or button clicks it. */
function press(el: HTMLElement) {
  expect(el.tabIndex).toBeGreaterThanOrEqual(0);
  act(() => el.focus());
  fireEvent.click(el);
}
const back = () => press(screen.getByRole('button', { name: 'Go back' }));
const forward = () => press(screen.getByRole('button', { name: 'Go forward' }));
const focused = () => document.activeElement as HTMLElement;
const search = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search' });
const lines = () => [...document.querySelectorAll<HTMLElement>('main table.dl-table tr[data-place]')];
const signalLink = (row: HTMLElement) => within(row).getAllByRole('link')[0];

describe('a round trip by keyboard', () => {
  it('goes from Health through Timing to a signal, and back to the same filtered row', () => {
    open('#/health');
    press(screen.getByRole('button', { name: /^Receiver latency: .* Failed$/ }));
    const toTiming = within(screen.getByRole('table', { name: 'Receiver latency, Failed' })).getAllByRole('link').find((a) => a.getAttribute('href')!.startsWith('#/timing'))!;
    const name = toTiming.getAttribute('aria-label')!;
    press(toTiming);
    expect(window.location.hash).toMatch(/^#\/timing/);

    fireEvent.change(search(), { target: { value: 'a' } });
    press(screen.getByRole('button', { name: /^Within limit \d/ }));
    const row = lines()[1];
    const place = row.dataset.place!;
    const listed = lines().length;
    press(signalLink(row));
    expect(window.location.hash).toMatch(/^#\/signals\/ICD-SIG-/);
    const signal = window.location.hash;

    back();
    expect(window.location.hash).toMatch(/^#\/timing/);
    expect(search().value).toBe('a');
    expect(screen.getByRole('button', { name: /^Within limit \d/ }).getAttribute('aria-pressed')).toBe('true');
    expect(lines()).toHaveLength(listed);
    expect(focused().closest('tr')!.dataset.place).toBe(place);
    expect(focused().tagName).toBe('A');

    forward();
    expect(window.location.hash).toBe(signal);
    back();
    back();
    expect(window.location.hash).toMatch(/^#\/health\//);
    expect(focused().getAttribute('aria-label')).toBe(name);
  });

  it('gives each place in the history the filters it was left with', () => {
    open('#/timing');
    fireEvent.change(search(), { target: { value: 'a' } });
    press(signalLink(lines()[0]));
    press(within(screen.getByRole('navigation', { name: 'Groups of screens' })).getByRole('link', { name: 'Analysis' }));
    fireEvent.change(search(), { target: { value: 'b' } });
    back();
    back();
    expect(search().value).toBe('a');
    forward();
    forward();
    expect(search().value).toBe('b');
  });
});

describe('a row that was removed since', () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>('main tr[data-record]')];
  const remove = (id: string) => act(() => { store.update((p) => ({ ...p, signals: p.signals.filter((s) => s.id !== id) })); });

  it('leaves the same list with its filter, the keyboard on the nearest row, and one line that says so', () => {
    open('#/signals');
    fireEvent.change(search(), { target: { value: 'a' } });
    const [, second, third] = rows();
    const [gone, next] = [second.dataset.record!, third.dataset.record!];
    press(within(second).getAllByRole('button')[0]);
    remove(gone);
    back();
    expect(window.location.hash).toBe('#/signals');
    expect(search().value).toBe('a');
    expect(focused().closest('tr')!.dataset.record).toBe(next);
    expect(screen.getByText(ROW_GONE)).toBeTruthy();
    // It is said once: the next page has no such line.
    press(within(focused().closest('tr')!).getAllByRole('button')[0]);
    expect(screen.queryByText(ROW_GONE)).toBeNull();
  });

  it('leads to the list, where Back would lead to a page of the removed record', () => {
    open('#/signals');
    const [, second, third] = rows();
    const gone = second.dataset.record!;
    press(within(second).getAllByRole('button')[0]);
    press(within(screen.getByRole('navigation', { name: 'Screens' })).getByRole('link', { name: 'Messages' }));
    remove(gone);
    back();
    expect(window.location.hash).toBe('#/signals');
    expect(focused().closest('tr')!.dataset.record).toBe(third.dataset.record);
    expect(screen.getByText(`${gone} is not in the project any more. This is the list you came from.`)).toBeTruthy();
  });
});
