import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { ask, type AskedAction } from '../src/webview/lib/askedActions';
import { MIN_WIDTH, setPanel } from '../src/webview/lib/panel';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';

const CAS = 'ICD-SIG-0611';
const MACH = 'ICD-SIG-0613';

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
function open(screenId: Parameters<typeof navigate>[0] = 'signals') {
  navigate('philosophy');
  render(<ProjectProvider initial={sampleProject()}><Grab /><Shell /></ProjectProvider>);
  act(() => navigate(screenId));
}
/** The host asks, and the page has time to draw. */
const asked = async (a: AskedAction) => {
  act(() => ask(a, store.project, () => undefined));
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
};
const inMain = (name: string) => within(screen.getByRole('main')).queryByRole('button', { name });

beforeEach(() => setPanel({ width: MIN_WIDTH, collapsed: false }));
afterEach(() => vi.restoreAllMocks());

describe('what the side bar menu asks for', () => {
  it('presses the button of the page, not one of an editor the panel keeps for another signal', async () => {
    open();
    fireEvent.click(document.querySelector<HTMLElement>(`main [data-record="${CAS}"]`)!.querySelectorAll('td')[1]);
    fireEvent.click(within(document.querySelector<HTMLElement>('.inspector-record:not([hidden])')!).getByRole('button', { name: /^(Edit definition|Replace signal)$/ }));
    fireEvent.click(document.querySelector<HTMLElement>(`main [data-record="${MACH}"]`)!.querySelectorAll('td')[1]);
    // A signal that was replaced has no Edit definition on its page. The editor kept for the other one has.
    act(() => store.update((p) => ({ ...p, signals: p.signals.map((x) => (x.id === MACH ? { ...x, retiredBy: CAS } : x)) })));
    const kept = document.querySelector<HTMLElement>('.inspector-record[hidden]')!;
    const hiddenEdit = within(kept).getByRole('button', { name: /^(Edit definition|Replace signal)$/, hidden: true });
    const clicks = vi.spyOn(HTMLElement.prototype, 'click');
    const say = vi.fn();

    act(() => ask({ action: 'edit', kind: 'signal', param: MACH }, store.project, say));
    await act(async () => { await new Promise((r) => setTimeout(r, 2400)); });
    expect(clicks.mock.contexts).not.toContain(hiddenEdit);
    expect(say).toHaveBeenCalledWith(expect.stringContaining('was not found'));
  }, 10000);

  it('says so when the record is not in the working copy, and goes nowhere', async () => {
    open('devices');
    act(() => store.update((p) => ({ ...p, signals: p.signals.filter((s) => s.id !== MACH) })));
    const say = vi.fn();
    const clicks = vi.spyOn(HTMLElement.prototype, 'click');
    act(() => ask({ action: 'delete', kind: 'signal', param: MACH }, store.project, say));
    expect(say).toHaveBeenCalledWith(expect.stringContaining(`${MACH} is not in the working copy`));
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(clicks).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/devices');
  });

  it('presses nothing when the person has gone to another screen meanwhile', async () => {
    open();
    const clicks = vi.spyOn(HTMLElement.prototype, 'click');
    act(() => { ask({ action: 'delete', kind: 'signal', param: MACH }, store.project, () => undefined); navigate('devices'); });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(clicks).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/devices');
  });

  it('presses nothing when the person has gone to another record of the same screen', async () => {
    open();
    const clicks = vi.spyOn(HTMLElement.prototype, 'click');
    act(() => { ask({ action: 'delete', kind: 'signal', param: MACH }, store.project, () => undefined); navigate('signals', CAS); });
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(clicks).not.toHaveBeenCalled();
  });

  it('says so when the button is disabled', async () => {
    open();
    const say = vi.fn();
    act(() => ask({ action: 'edit', kind: 'message', param: 'ICD-MSG-0142' }, store.project, say));
    await waitFor(() => expect(inMain('Edit message')).toBeTruthy());
    const button = inMain('Edit message') as HTMLButtonElement;
    button.disabled = true;
    act(() => ask({ action: 'edit', kind: 'message', param: 'ICD-MSG-0142' }, store.project, say));
    await waitFor(() => expect(say).toHaveBeenCalledWith(expect.stringContaining('not available')));
  });

  it.each([
    ['device', 'ADC-1', /ADC-1 cannot be deleted yet|Delete ADC-1\?/],
    ['message', 'ICD-MSG-0142', /Delete AirData_Status\?|AirData_Status cannot be deleted/],
    ['signal', MACH, /Delete \[?Mach\]?\?|cannot be deleted/],
  ] as const)('the first press of Delete on a %s only opens the question, and deletes nothing', async (kind, param, heading) => {
    open();
    const before = store.project;
    await asked({ action: 'delete', kind, param });
    expect(screen.getAllByRole('heading').some((h) => heading.test(h.textContent ?? ''))).toBe(true);
    expect(store.project).toBe(before);
  });
});
