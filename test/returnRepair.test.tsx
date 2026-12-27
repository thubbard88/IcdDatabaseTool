import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { opened } from '../src/webview/lib/openEdits';
import { rename } from '../src/webview/lib/rename';
import { beginAt, forgetRecord, navigate, parseHash } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
function open(hash = '#/checks', p: Project = sampleProject()) {
  window.location.hash = hash;
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
}
const change = (fn: (p: Project) => Project) => act(() => store.update(fn));
const go = (...args: Parameters<typeof navigate>) => act(() => navigate(...args));
const click = (name: string | RegExp, role = 'button') => fireEvent.click(screen.getByRole(role, { name }));
const wayBack = () => screen.queryByRole('region', { name: 'Way back' });
const focused = () => document.activeElement as HTMLElement;
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const said = () => screen.getAllByRole('status').map((x) => x.textContent).join(' ');
const address = () => parseHash(window.location.hash);
const list = () => document.querySelector<HTMLElement>('.review-list')!;
const scrollY = (y: number) => Object.defineProperty(window, 'scrollY', { value: y, configurable: true, writable: true });
/** Focus and then click, as a browser does. */
function follow(name: string) {
  const link = screen.getByRole('link', { name });
  act(() => link.focus());
  fireEvent.click(link);
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); scrollY(0); });

describe('returning from a repair', () => {
  it('follows a finding, changes a field and returns to the same filter, scope, selection, focus and scroll', () => {
    open();
    click('Crew_Alerts');
    click('Only Crew_Alerts');
    click('All 1');
    const row = document.querySelector<HTMLElement>('.review-list .review-pick')!.textContent!;
    const link = document.querySelector<HTMLAnchorElement>('[data-review^="go:"]')!;
    const name = link.getAttribute('aria-label')!;
    list().scrollTop = 40;
    scrollY(120);
    act(() => link.focus());
    fireEvent.click(link);
    expect(address().screen).not.toBe('checks');
    change((p) => ({ ...p, signals: p.signals.map((s, i) => (i ? s : { ...s, description: 'Mended' })) }));
    click('Back to Checks');

    expect(address().screen).toBe('checks');
    expect(pressed('All 1')).toBe('true');
    expect(pressed('Only Crew_Alerts')).toBe('true');
    expect(pressed(row)).toBe('true');
    expect(focused().getAttribute('aria-label')).toBe(name);
    expect(list().scrollTop).toBe(40);
    expect(vi.mocked(window.scrollTo)).toHaveBeenLastCalledWith(0, 120);
    expect(wayBack()).toBeNull();
    // It was a step back in the history and not a new page, so Forward leads to the repair again.
    expect(screen.getByRole('button', { name: 'Go forward' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('brings back the search, grouping and focus of a screen, over several pages', () => {
    open('#/signals');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'altitude' } });
    const box = screen.getByLabelText('Search');
    act(() => box.focus());
    go('devices', 'ADC-1', undefined, true, { label: 'Signals' });
    go('buses', undefined, undefined, true);
    expect(within(wayBack()!).getByRole('button').textContent).toBe('Back to Signals');
    click('Back to Signals');
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('altitude');
    expect(focused()).toBe(screen.getByLabelText('Search'));
    expect(wayBack()).toBeNull();
  });

  it('nests: a repair inside a repair returns to the first, which still has its own way back', () => {
    open('#/signals');
    go('devices', 'ADC-1', undefined, true, { label: 'Signals' });
    go('buses', undefined, undefined, true, { label: 'ADC-1' });
    click('Back to ADC-1');
    expect(address()).toMatchObject({ screen: 'devices' });
    click('Back to Signals');
    expect(address().screen).toBe('signals');
    expect(wayBack()).toBeNull();
  });

  it('ends the way back where the page it leads to is reached some other way', () => {
    open('#/signals');
    go('devices', 'ADC-1', undefined, true, { label: 'Signals' });
    go('signals');
    go('buses');
    expect(wayBack()).toBeNull();
  });

  it('keeps the way back to Checks on a page reached from the repair page', () => {
    open();
    follow('Open in Connections: RS422-M1');
    go('signals', undefined, undefined, true);
    click('Back to Checks');
    expect(said()).toMatch(/Looked at, still open: RS422-M1/);
  });

  it('says why the row left the filter and shows it only when asked', () => {
    const named = (name: string) => (p: Project): Project => ({ ...p, messages: p.messages.map((m) => (m.id === 'ICD-MSG-0142' ? { ...m, name } : m)) });
    const p = named('class')(sampleProject());
    const id = 'code-name:message/ICD-MSG-0142';
    expect(runChecks(p).findings.find((f) => f.id === id)!.level).toBe('Warning');
    open('#/checks', p);
    click(/^Warnings/);
    const link = document.querySelector<HTMLAnchorElement>(`[data-review="go:${id}"]`)!;
    expect(link).toBeTruthy();
    fireEvent.click(link);
    change(named('int'));
    click('Back to Checks');

    expect(pressed(screen.getByRole('button', { name: /^Warnings/ }).textContent!)).toBe('true');
    expect(said()).toMatch(/int is an error now, and the list shows warnings only\./);
    expect(said()).not.toMatch(/The list is filtered/);
    // Nothing else was chosen in its place.
    expect(document.querySelector('.review-list [aria-pressed="true"]')).toBeNull();
    click('Show repaired path');
    expect(pressed(screen.getByRole('button', { name: /^All/ }).textContent!)).toBe('true');
    expect(focused().getAttribute('data-review')).toBe(`row:${id}`);
    expect(focused().getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Show repaired path' })).toBeNull();
  });

  it('returns to the record under its new name, and says when it is gone', () => {
    open('#/devices/ADC-1');
    go('buses', undefined, undefined, true, { label: 'ADC-1' });
    change((p) => rename(p, 'devices', 'ADC-1', 'ADC-OLD'));
    expect(wayBack()!.querySelector('.warn')).toBeNull();
    click('Back to ADC-1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('ADC-OLD');
    click('Go forward');
    change((p) => ({ ...p, devices: p.devices.filter((d) => d.id !== 'ADC-OLD') }));
    expect(wayBack()!.textContent).toMatch(/is not in the project any more/);
  });

  it('asks before unsaved text on the way is lost', () => {
    open('#/signals');
    go('buses', undefined, undefined, true, { label: 'Signals' });
    let close = () => {};
    act(() => { close = opened({ key: 'x', name: 'the bus' }); });
    click('Back to Signals');
    expect(address().screen).toBe('buses');
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => close());
  });

  it('forgets the way back with the history: another folder, and the page VS Code restores', () => {
    open('#/signals');
    go('buses', undefined, undefined, true, { label: 'Signals' });
    act(() => forgetRecord(() => false));
    expect(wayBack()).toBeNull();
    go('devices', undefined, undefined, true, { label: 'Buses' });
    act(() => beginAt({ screen: 'devices' }));
    expect(wayBack()).toBeNull();
  });
});
