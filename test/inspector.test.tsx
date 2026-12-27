import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { analogPaths } from '../src/webview/lib/analogDelay';
import { runChecks } from '../src/webview/lib/checks';
import { currentDraft } from '../src/webview/lib/addSignalSession';
import { MIN_WIDTH, setPanel } from '../src/webview/lib/panel';
import { rename } from '../src/webview/lib/rename';
import { navigate, parseHash } from '../src/webview/lib/router';
import { timingPaths } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

vi.mock('../src/webview/lib/timing', async (original) => {
  const real = await original<typeof import('../src/webview/lib/timing')>();
  return { ...real, timingPaths: vi.fn(real.timingPaths) };
});
vi.mock('../src/webview/lib/analogDelay', async (original) => {
  const real = await original<typeof import('../src/webview/lib/analogDelay')>();
  return { ...real, analogPaths: vi.fn(real.analogPaths) };
});
vi.mock('../src/webview/lib/checks', async (original) => {
  const real = await original<typeof import('../src/webview/lib/checks')>();
  return { ...real, runChecks: vi.fn(real.runChecks) };
});

const CAS = 'ICD-SIG-0611';
const MACH = 'ICD-SIG-0613';
const CAN = 'ICD-PHY-0301-F1';

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
function open(p: Project = sampleProject()) {
  navigate('philosophy');
  const view = render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
  act(() => navigate('signals'));
  return view;
}
const main = () => within(screen.getByRole('main'));
const row = (id: string) => document.querySelector<HTMLElement>(`main [data-record="${id}"]`)!;
const pick = (id: string) => fireEvent.click(row(id).querySelectorAll('td')[1]);
const panel = () => within(document.querySelector<HTMLElement>('.inspector:not([hidden])')!);
/** The record on show, without one kept out of sight for its unfinished edit. */
const shown = () => within(document.querySelector<HTMLElement>('.inspector-record:not([hidden])')!);
const heading = () => document.querySelector<HTMLElement>('.inspector-record:not([hidden]) h2')!;
const title = () => heading().textContent;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const address = () => parseHash(window.location.hash);
const place = (text: RegExp) => shown().getAllByRole('button').find((b) => b.className === 'inspector-place' && text.test(b.textContent!))!;
const resize = (width: number) => act(() => { vi.stubGlobal('innerWidth', width); window.dispatchEvent(new Event('resize')); });

/** The airspeed in a second message, which another LRU publishes on the same bus. */
function twoPublishers(): Project {
  const p = sampleProject();
  const m = p.messages.find((x) => x.signalIds.includes(CAS))!;
  const r = p.realizations.find((x) => x.id === 'ICD-PHY-0301')!;
  return {
    ...p,
    messages: [...p.messages, { ...m, id: 'ICD-MSG-0900', name: 'AirData_Backup', signalIds: [CAS] }],
    realizations: [...p.realizations, { ...r, id: 'ICD-PHY-0900', messageId: 'ICD-MSG-0900', frames: r.frames.map((f) => ({ ...f, id: 'ICD-PHY-0900-F1' })) }],
    roles: { ...p.roles, 'ICD-MSG-0900': { 'FCC-B': 'P', 'FCC-A': 'S' } },
  };
}

beforeEach(() => { expect(currentDraft()).toBeUndefined(); setPanel({ width: 380, collapsed: false }); });
afterEach(() => vi.unstubAllGlobals());

describe('the properties of a signal', () => {
  it('stand beside the list, and say what is missing', async () => {
    open();
    expect(document.querySelector('.inspector:not([hidden])')).toBeNull();
    pick(CAS);
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(row(CAS).getAttribute('aria-current')).toBe('true');
    expect(main().getByRole('heading', { level: 1, name: 'Signal catalogue' })).toBeTruthy();
    const facts = Object.fromEntries([...document.querySelector('.inspector .facts')!.children].map((x) => [x.querySelector('dt')!.textContent!.trim(), x.querySelector('dd')!.textContent]));
    expect(facts).toMatchObject({ 'Permanent ID': CAS, Unit: 'kt', 'Required range': '0 to 512 kt', Accuracy: 'Not set', 'Required rate': '50 Hz', 'Specified delay': '20 ms', 'End-to-end limit': '40 ms' });
    expect(shown().getByRole('link', { name: 'Open the signal page' }).getAttribute('href')).toBe(`#/signals/${CAS}`);
    expect((await shown().findByRole('list', { name: 'Findings about this signal' })).textContent).toMatch(/1\.3 ms past/);
  });

  it('choose no place, encoding or receiver where there are several', () => {
    open(twoPublishers());
    pick(CAS);
    expect(shown().getByText(/places and 2 publishers\. Choose one/)).toBeTruthy();
    expect(shown().queryByRole('heading', { name: /^Encoding on/ })).toBeNull();
    expect(shown().queryByRole('heading', { name: 'Delay to each receiver' })).toBeNull();
    expect(shown().queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(shown().getByText('from ADC-1')).toBeTruthy();
    expect(shown().getByText('from FCC-B')).toBeTruthy();

    fireEvent.click(place(/ICD-PHY-0900-F1/));
    expect(address().target).toEqual({ message: 'ICD-MSG-0900', realization: 'ICD-PHY-0900', frame: 'ICD-PHY-0900-F1', signal: CAS });
    expect(within(shown().getByRole('list', { name: 'Receivers' })).getAllByRole('button').map((b) => b.querySelector('strong')!.textContent)).toEqual(['FCC-A']);

    fireEvent.click(place(/ICD-PHY-0301-F1/));
    expect(shown().getByText(/Choose a receiver/)).toBeTruthy();
    fireEvent.click(place(/^FCC-A/));
    expect(address().target?.receiver).toBe('ICD-DEV-0004');
    expect(shown().getByRole('link', { name: 'Open in Timing' }).getAttribute('href')).toContain(`frame=${CAN}`);
  });

  it('work out each analysis once for a project, whatever is looked at', async () => {
    const p = sampleProject();
    open(p);
    const calls = () => [timingPaths, analogPaths, runChecks].map((f) => vi.mocked(f as (q: Project) => unknown).mock.calls.filter(([q]) => q === store.project).length);
    const look = async (id: string) => {
      pick(id);
      await waitFor(() => expect(shown().queryByText('Checking…')).toBeNull());
      fireEvent.click(place(/-F1/));
    };
    await look(CAS);
    const once = calls();
    expect(once[2]).toBe(1);
    await look(MACH);
    await look('ICD-SIG-0612');
    expect(calls()).toEqual(once);
  });

  it('say so when the signal is deleted, and are back after Undo', () => {
    open();
    pick(MACH);
    act(() => store.update((q) => ({ ...q, signals: q.signals.filter((s) => s.id !== MACH) })));
    expect(title()).toBe(MACH);
    expect(shown().getByRole('status').textContent).toMatch(/not in the project any more/);
    expect(shown().queryByRole('heading', { level: 3 })).toBeNull();
    act(() => store.undo());
    expect(title()).toBe('[Mach]');
  });

  it('keep a committed specification fixed', () => {
    const p = sampleProject();
    open({ ...p, committed: designOf(stored(p)), commitDraft: '' });
    pick(CAS);
    expect(shown().getByText(/The specification is fixed/)).toBeTruthy();
    expect(shown().getByRole('button', { name: 'Replace signal' })).toBeTruthy();
    expect(shown().queryByRole('button', { name: 'Edit signal' })).toBeNull();
  });
});

describe('an unfinished edit in the panel', () => {
  const max = () => shown().getByLabelText('Maximum') as HTMLInputElement;
  it('is kept while another signal, and another screen, is looked at', () => {
    open();
    pick(CAS);
    fireEvent.click(shown().getByRole('button', { name: /^(Edit|Replace) signal$/ }));
    fireEvent.change(max(), { target: { value: '777' } });
    pick(MACH);
    expect(title()).toBe('[Mach]');
    expect(panel().getByText(/unfinished edit of/).textContent).toContain('[Calibrated Airspeed]');
    act(() => navigate('devices'));
    press('Go back');
    fireEvent.click(panel().getByRole('button', { name: 'Go on with it' }));
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(max().value).toBe('777');
    fireEvent.click(shown().getByRole('button', { name: 'Cancel' }));
    pick(MACH);
    expect(panel().queryByText(/unfinished edit of/)).toBeNull();
  });
  it('is kept while another place of the same signal is looked at', () => {
    open();
    pick(CAS);
    fireEvent.click(place(/ICD-PHY-0301-F1/));
    fireEvent.click(shown().getByRole('button', { name: 'Change what is sent' }));
    const visible = () => [...document.querySelectorAll<HTMLInputElement>('.inspector-record:not([hidden]) .inspector-held:not([hidden]) input')];
    const box = visible().find((x) => x.type !== 'checkbox' && x.type !== 'radio')!;
    fireEvent.change(box, { target: { value: '33' } });
    fireEvent.click(place(/ICD-PHY-0302-F1/));
    expect(visible()).toHaveLength(0);
    fireEvent.click(shown().getByRole('button', { name: 'Go on with it' }));
    expect(visible()).toContain(box);
    expect(box.value).toBe('33');
  });
});

describe('Back and Forward', () => {
  it('bring back the search, filter, grouping, sort, selection, scroll and focus', () => {
    open();
    fireEvent.change(main().getByLabelText('Search'), { target: { value: 'air' } });
    fireEvent.change(main().getByLabelText('Group by'), { target: { value: 'none' } });
    fireEvent.click(main().getByRole('button', { name: /^With problems/ }));
    fireEvent.click(within(main().getByRole('columnheader', { name: /Specified delay/ })).getByRole('button'));
    const listed = () => [...document.querySelectorAll<HTMLElement>('main [data-record]')].map((x) => x.dataset.record);
    const before = listed();
    pick(CAS);
    fireEvent.click(place(/ICD-PHY-0301-F1/));
    const box = document.querySelector<HTMLElement>('[data-scroll="signals"]')!;
    box.scrollLeft = 60;
    const link = shown().getByRole('link', { name: 'Open the frame in Messages' });
    link.focus();
    fireEvent.click(link);
    expect(address()).toMatchObject({ screen: 'messages', target: { frame: CAN, signal: CAS } });

    // The list is used for something else meanwhile.
    act(() => navigate('signals'));
    fireEvent.change(main().getByLabelText('Search'), { target: { value: 'left' } });
    press('Go back');
    press('Go back');
    expect(listed()).toEqual(before);
    expect((main().getByLabelText('Search') as HTMLInputElement).value).toBe('air');
    expect((main().getByLabelText('Group by') as HTMLSelectElement).value).toBe('none');
    expect(address().target).toMatchObject({ signal: CAS, frame: CAN });
    expect(document.querySelector<HTMLElement>('[data-scroll="signals"]')!.scrollLeft).toBe(60);
    expect(document.activeElement).toBe(shown().getByRole('link', { name: 'Open the frame in Messages' }));
    press('Go forward');
    press('Go forward');
    expect((main().getByLabelText('Search') as HTMLInputElement).value).toBe('left');
  });

  it('go from the catalogue to a field and a finding, and back', async () => {
    open();
    pick(CAS);
    fireEvent.click(place(/ICD-PHY-0301-F1/));
    fireEvent.click(shown().getByRole('link', { name: 'Open the frame in Messages' }));
    expect(address().screen).toBe('messages');
    press('Go back');
    const found = await shown().findByRole('list', { name: 'Findings about this signal' });
    fireEvent.click(within(found).getAllByRole('link', { name: /^Show in Checks/ })[0]);
    expect(address().screen).toBe('checks');
    expect(address().target?.finding).toBeTruthy();
    press('Go back');
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(address().target).toMatchObject({ signal: CAS, frame: CAN });
  });

  it('come back from an LRU to the selected signal', () => {
    open();
    pick(CAS);
    fireEvent.click(shown().getByRole('link', { name: 'ADC-1' }));
    expect(address()).toMatchObject({ screen: 'devices', param: 'ADC-1' });
    press('Go back');
    expect(title()).toBe('[Calibrated Airspeed]');
  });

  it('pass over the rows looked at, and not over the pages', () => {
    open();
    pick(CAS);
    pick(MACH);
    press('Go back');
    expect(address().screen).toBe('philosophy');
    press('Go forward');
    expect(title()).toBe('[Mach]');
  });

  it('find an LRU by what it is, also when its name has changed hands', () => {
    open();
    act(() => navigate('devices', 'ADC-1'));
    act(() => navigate('signals'));
    act(() => store.update((q) => rename(rename(q, 'devices', 'ADC-1', 'OLD-ADC'), 'devices', 'FCC-B', 'ADC-1')));
    press('Go back');
    expect(main().getByRole('heading', { level: 1 }).textContent).toContain('OLD-ADC');
  });
});

describe('the panel by keyboard', () => {
  it('follows the arrow keys, takes the focus on Enter and gives it back on Escape', () => {
    open();
    pick(CAS);
    const start = row(CAS);
    start.focus();
    fireEvent.keyDown(start, { key: 'ArrowDown' });
    const next = document.activeElement as HTMLElement;
    expect(next.dataset.record).not.toBe(CAS);
    expect(address().target).toEqual({ signal: next.dataset.record });
    expect(document.querySelectorAll('main [data-record][tabindex="0"]')).toHaveLength(1);
    fireEvent.keyDown(next, { key: 'Enter' });
    expect(document.activeElement).toBe(heading());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(next);
  });

  it('is resized and collapsed from its edge', async () => {
    open();
    pick(CAS);
    const edge = () => panel().getByRole('separator');
    fireEvent.keyDown(edge(), { key: 'ArrowLeft' });
    expect(edge().getAttribute('aria-valuenow')).toBe('404');
    fireEvent.keyDown(edge(), { key: 'Home' });
    fireEvent.keyDown(edge(), { key: 'ArrowRight' });
    expect(edge().getAttribute('aria-valuenow')).toBe(String(MIN_WIDTH));
    fireEvent.keyDown(edge(), { key: 'Enter' });
    expect(document.querySelector('.inspector:not([hidden])')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(row(CAS)));
    press('Properties');
    expect(title()).toBe('[Calibrated Airspeed]');
  });

  it('is a drawer in a narrow editor, and gives the focus back to the row', async () => {
    open();
    resize(600);
    pick(CAS);
    expect(screen.getByRole('dialog', { name: 'Properties' })).toBeTruthy();
    expect(document.activeElement).toBe(heading());
    press('Close properties');
    expect(screen.queryByRole('dialog', { name: 'Properties' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(row(CAS)));
  });
});

describe('another project', () => {
  it('opens no record of the last one', async () => {
    vi.resetModules();
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => undefined }));
    const fresh = { ...(await import('../src/webview/App')), ...(await import('../src/webview/lib/router')) };
    render(<fresh.App />);
    const post = (session: number, folder: string, reason: 'load' | 'external') => act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason, session, folder, revision: `${session}-${reason}`, project: sampleProject() } }));
    });
    post(1, '/one', 'load');
    act(() => fresh.navigate('devices', 'ADC-1'));
    act(() => fresh.navigate('signals'));
    pick(CAS);
    post(1, '/one', 'external');
    expect(title()).toBe('[Calibrated Airspeed]');
    post(2, '/two', 'load');
    expect(document.querySelector('.inspector:not([hidden])')).toBeNull();
    expect(document.querySelector('main .selected')).toBeNull();
    expect(screen.getByRole('button', { name: 'Go back' }).getAttribute('aria-disabled')).toBe('true');
  });
});
