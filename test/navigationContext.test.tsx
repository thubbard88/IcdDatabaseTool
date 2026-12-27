import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { FLIGHT_SOFTWARE } from '../src/core/bindings/columns';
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

describe('named views', () => {
  const views = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'View' });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  const choose = (value: string) => { act(() => views().focus()); fireEvent.change(views(), { target: { value } }); };
  const sortByType = () => press(screen.getByRole('button', { name: 'Type', pressed: false }));
  const sortedBy = () => document.querySelector('th[aria-sort]')!.textContent;
  const keepAs = (name: string) => {
    press(button('Keep view'));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name of the view' }));
    fireEvent.change(focused(), { target: { value: name } });
    fireEvent.submit(focused().closest('form')!);
  };

  /** The page as the editor hosts it, on the project of one folder. A second call draws it again, as a restart does. */
  async function hosted() {
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.resetModules();
    const { ProjectProvider: Provider } = await import('../src/webview/model/store');
    const { Shell: Page } = await import('../src/webview/App');
    const { toSend } = await import('../src/core/stored/records');
    render(<Provider><Page /></Provider>);
    let session = 0;
    return async (folder: string) => {
      session += 1;
      await act(async () => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session, revision: 'r', folder, project: toSend(sampleProject()), place: { screen: 'signals' } } })); });
    };
  }

  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it('are kept, opened again after a restart of the page, renamed and deleted, and stay with their project', async () => {
    let load = await hosted();
    await load('/one');
    expect(screen.queryByRole('button', { name: 'Keep view' })).toBeNull();
    fireEvent.change(search(), { target: { value: 'air' } });
    sortByType();
    keepAs('Air data');
    expect(views().value).toBe('=Air data');
    expect(document.activeElement).toBe(views());
    // It is no edit of the project.
    expect(button('Discard changes').title).toBe('There are no unsaved edits.');

    cleanup();
    load = await hosted();
    await load('/one');
    choose('');
    expect(search().value).toBe('');
    expect(sortedBy()).toContain('Signal');
    choose('=Air data');
    expect(search().value).toBe('air');
    expect(sortedBy()).toContain('Type');

    await load('/two');
    expect(within(views()).queryByRole('option', { name: 'Air data' })).toBeNull();
    expect(search().value).toBe('');
    await load('/one');
    choose('=Air data');

    press(button('Rename view'));
    fireEvent.change(focused(), { target: { value: 'Air' } });
    fireEvent.submit(focused().closest('form')!);
    expect(within(views()).getByRole('option', { name: 'Air' })).toBeTruthy();
    press(button('Delete view'));
    expect(within(views()).queryByRole('option', { name: 'Air' })).toBeNull();
    // What it showed is still shown.
    expect(search().value).toBe('air');
  });

  it('leave a name field with Escape', () => {
    open('#/signals');
    sortByType();
    press(button('Keep view'));
    fireEvent.keyDown(focused(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Name of the view' })).toBeNull();
    expect(document.activeElement).toBe(views());
  });

  it.each(['#/devices', '#/routing', '#/timing', '#/requirements', '#/software', `#/endpoints/${FLIGHT_SOFTWARE.target}`])('are offered at %s', (hash) => {
    open(hash);
    expect(views().value).toBe('');
  });
});
