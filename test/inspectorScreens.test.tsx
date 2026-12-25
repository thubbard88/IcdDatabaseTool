import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { evaluateRoute } from '../src/webview/lib/interfaces';
import { setPanel } from '../src/webview/lib/panel';
import { currentRoute, pinnedRoute } from '../src/webview/lib/currentName';
import { missingParts } from '../src/webview/lib/targets';
import { rename } from '../src/webview/lib/rename';
import { navigate, parseHash, type Target } from '../src/webview/lib/router';
import { ADD_MESSAGE, messageGuide } from '../src/webview/lib/addMessageSession';
import { crumbsOf, selectedOn } from '../src/webview/lib/selection';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { largeProject } from './largeProject';
import { runChecks, type ScreenId } from '../src/webview/lib/checks';

vi.mock('../src/webview/lib/checks', async (original) => {
  const real = await original<typeof import('../src/webview/lib/checks')>();
  return { ...real, runChecks: vi.fn(real.runChecks) };
});
vi.mock('../src/webview/lib/interfaces', async (original) => {
  const real = await original<typeof import('../src/webview/lib/interfaces')>();
  return { ...real, evaluateRoute: vi.fn(real.evaluateRoute) };
});

const AIR = 'ICD-MSG-0142';
const CAS = 'ICD-SIG-0611';
const MACH = 'ICD-SIG-0613';
let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
function open(at: ScreenId, param?: string, target?: Target, p: Project = sampleProject()) {
  act(() => navigate('philosophy'));
  render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
  act(() => navigate(at, param, target));
}
const uid = (name: string) => store.project.devices.find((d) => d.id === name)!.uid!;
const row = (id: string) => document.querySelector<HTMLElement>(`main [data-record="${id}"]`)!;
const title = () => document.querySelector('.inspector:not([hidden]) .inspector-record:not([hidden]) h2')?.textContent;
const shown = () => within(document.querySelector<HTMLElement>('.inspector-record:not([hidden])')!);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const address = () => parseHash(window.location.hash);
const seen: HTMLElement[] = [];

beforeEach(() => {
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = function (this: HTMLElement) { seen.push(this); } as never;
  seen.length = 0;
  setPanel({ width: 380, collapsed: false });
});
afterEach(() => { cleanup(); delete (Element.prototype as Partial<Element>).scrollIntoView; });

describe('LRUs', () => {
  it('shows an LRU beside the catalogue, which Back brings back as it was', () => {
    open('devices');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'air data' } });
    fireEvent.click(row(uid('ADC-1')).querySelectorAll('td')[0]);
    expect(title()).toBe('ADC-1');
    expect(address()).toEqual({ screen: 'devices', param: undefined, target: { device: uid('ADC-1') } });
    expect(shown().getByRole('list', { name: 'Published' }).textContent).toContain('AirData_Status on CAN-A and A429-TX3');
    fireEvent.click(shown().getByRole('link', { name: 'Open the LRU page' }));
    expect(title()).toBeUndefined();
    press('Go back');
    expect(title()).toBe('ADC-1');
    expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('air data');
  });

  it('stays on the LRU through a rename, and says when it is deleted', () => {
    open('devices', undefined, { device: 'ADC-1' });
    const id = uid('ADC-1');
    act(() => store.update((p) => rename(rename(p, 'devices', 'ADC-1', 'OLD-ADC'), 'devices', 'FCC-B', 'ADC-1')));
    act(() => navigate('checks'));
    press('Go back');
    expect(title()).toBe('OLD-ADC');
    act(() => store.update((p) => ({ ...p, devices: p.devices.filter((d) => d.uid !== id) })));
    expect(title()).toBe(id);
    expect(shown().getByRole('status').textContent).toMatch(/not in the project any more/);
  });

  it('edits with the editors of the page, as one step each', () => {
    open('devices', undefined, { device: 'ADC-1' });
    press('Edit identity and power');
    fireEvent.change(shown().getByLabelText('Title'), { target: { value: 'Another' } });
    expect(store.project.devices.find((d) => d.id === 'ADC-1')!.title).toBe('Another');
    act(() => store.undo());
    expect(store.dirty).toBe(false);
  });
});

describe('a link from elsewhere', () => {
  it('brings the row into view, and a choice in the list, Back or an edit does not', () => {
    open('signals', undefined, { signal: MACH });
    expect(seen).toEqual([row(MACH)]);
    fireEvent.click(row(CAS).querySelectorAll('td')[1]);
    act(() => navigate('devices', undefined, { device: 'ADC-1' }));
    expect(seen).toEqual([expect.anything(), row(uid('ADC-1'))]);
    press('Go back');
    act(() => store.update((p) => ({ ...p, signals: [...p.signals] })));
    expect(seen).toHaveLength(2);
  });
  it('to a row that is filtered away offers to show it, and then does', () => {
    open('signals');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'left' } });
    act(() => navigate('signals', undefined, { signal: MACH }));
    expect(title()).toBe('[Mach]');
    expect(row(MACH)).toBeNull();
    press('Show it');
    expect(seen).toEqual([row(MACH)]);
  });
});

describe('Routing', () => {
  const cell = (name: RegExp) => within(screen.getByRole('grid')).getByRole('button', { name });
  it('keeps the chosen cell in the address, and changes nothing', () => {
    open('routing');
    fireEvent.click(cell(/^FCC-A is a receiver of AirData_Status/));
    expect(title()).toBe('AirData_Status at FCC-A');
    expect(address()).toEqual({ screen: 'routing', param: undefined, target: { message: AIR, device: 'FCC-A' } });
    fireEvent.click(cell(/^DCU no role AirData_Status/));
    expect(shown().getByText(/DCU has no role in this message/)).toBeTruthy();
    expect(store.dirty).toBe(false);
    fireEvent.click(shown().getByRole('button', { name: 'FCC-B' }));
    expect(title()).toBe('AirData_Status at FCC-B');
    expect(document.activeElement!.textContent).toBe('AirData_Status at FCC-B');
  });
  it('comes back to the cell, the filters and Review', () => {
    open('routing');
    fireEvent.change(screen.getByLabelText('Bus or link'), { target: { value: 'CAN-A' } });
    press('Edit');
    fireEvent.click(cell(/^FCC-A is a receiver of AirData_Status/));
    fireEvent.click(shown().getByRole('link', { name: 'Ports of FCC-A' }));
    press('Go back');
    expect(title()).toBe('AirData_Status at FCC-A');
    expect((screen.getByLabelText('Bus or link') as HTMLSelectElement).value).toBe('CAN-A');
    expect(screen.getByRole('button', { name: 'Review' }).getAttribute('aria-pressed')).toBe('true');
  });
  it('gives the focus back to the cell on Escape in the panel, and lets go of it on Escape in the matrix', () => {
    open('routing', AIR, { receiver: 'FCC-A' });
    const at = cell(/^FCC-A is a receiver of AirData_Status/);
    act(() => document.querySelector<HTMLElement>('.inspector h2')!.focus());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(at);
    fireEvent.keyDown(at, { key: 'Escape' });
    expect(title()).toBeUndefined();
    act(() => navigate('checks'));
    act(() => navigate('routing'));
    expect(title()).toBeUndefined();
  });
  it('gives the focus to the cell a link names, also when it is the one chosen', () => {
    open('routing');
    const at = cell(/^FCC-A is a receiver of AirData_Status/);
    fireEvent.click(at);
    act(() => screen.getByLabelText('Search messages').focus());
    act(() => navigate('routing', AIR, { receiver: 'FCC-A' }));
    expect(document.activeElement).toBe(at);
  });
  it('starts a message from the LRU of the chosen cell, also after a rename', () => {
    open('routing');
    fireEvent.click(cell(/^ADC-1 publishes AirData_Status/));
    act(() => store.update((p) => rename(p, 'devices', 'ADC-1', 'ADC-X')));
    press('Add message from ADC-X');
    expect(address()).toMatchObject({ screen: 'messages', param: ADD_MESSAGE });
    expect(messageGuide.current()!.draft.publisher).toBe('ADC-X');
    expect(title()).toBeUndefined();
    act(() => messageGuide.end());
  });
  it('works out one route for a cell that is chosen, and not the matrix again', () => {
    open('routing');
    vi.mocked(evaluateRoute).mockClear();
    fireEvent.click(cell(/^FCC-A is a receiver of AirData_Status/));
    expect(vi.mocked(evaluateRoute).mock.calls.length).toBeLessThanOrEqual(1);
  });
  it('runs the checks of a large project once, and only after a pause', async () => {
    open('routing', undefined, undefined, largeProject(60));
    const first = (name: RegExp) => within(screen.getByRole('grid')).getAllByRole('button', { name })[0];
    vi.mocked(runChecks).mockClear();
    for (const name of [/^FCC-A is a receiver of ADC-1\.AirData_Status/, /^FCC-B is a receiver of ADC-1\.AirData_Status/, /^DCU no role ADC-1\.AirData_Status/]) fireEvent.click(first(name));
    expect(shown().getByText('Checking…')).toBeTruthy();
    expect(runChecks).not.toHaveBeenCalled();
    await waitFor(() => expect(shown().queryByText('Checking…')).toBeNull());
    fireEvent.click(first(/^FCC-A is a receiver of ADC-1\.AirData_Status/));
    expect(shown().queryByText('Checking…')).toBeNull();
    expect(runChecks).toHaveBeenCalledTimes(1);
  });
});

describe('Topology', () => {
  const card = (name: string) => within(screen.getByTestId('topology-canvas')).getByRole('group', { name });
  it('shows an LRU, a bus and a route, and opens a page by its name', () => {
    open('topology');
    fireEvent.click(card('FCC-A'));
    expect(title()).toBe('FCC-A');
    fireEvent.click(card('CAN-A'));
    expect(title()).toBe('CAN-A');
    expect(address().target).toEqual({ bus: store.project.buses.find((b) => b.name === 'CAN-A')!.id });
    expect(shown().getByRole('list', { name: 'LRUs on CAN-A' }).textContent).toContain('ADC-1');
    act(() => navigate('topology', AIR));
    const line = within(screen.getByRole('region', { name: 'Routes of AirData_Status' })).getAllByRole('row').find((r) => /FCC-A/.test(r.textContent!))!;
    fireEvent.click(line.querySelectorAll('td')[0]);
    expect(title()).toBe('AirData_Status at FCC-A');
    // The page stays about its message.
    expect(address().param).toBe(AIR);
    expect(screen.getByRole('group', { name: 'Message shown' })).toBeTruthy();
    fireEvent.click(within(card('FCC-A')).getByRole('link', { name: 'FCC-A' }));
    expect(address()).toMatchObject({ screen: 'devices', param: 'FCC-A' });
  });
  it('proposes a connection there, but applies it on Routing', () => {
    open('topology', 'ICD-MSG-0150', { receiver: 'EICAS' });
    expect(title()).toBe('FCC_ModeCmd at EICAS');
    expect(shown().queryByRole('button', { name: 'Apply' })).toBeNull();
  });
});

describe('Messages', () => {
  const field = (name: RegExp) => within(screen.getByRole('group', { name: 'Fields' })).getByRole('button', { name });
  it('shows the signal of a field and of a row, on the bus that is on show', () => {
    open('messages', AIR);
    expect(title()).toBeUndefined();
    fireEvent.click(field(/\[Mach\]/));
    expect(title()).toBe('[Mach]');
    expect(address().target).toMatchObject({ realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1', signal: MACH });
    fireEvent.click(row(CAS).querySelectorAll('td')[1]);
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(field(/Calibrated Airspeed/).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('follows a place chosen in the panel, and Back brings the field back', () => {
    open('messages', AIR, { realization: 'ICD-PHY-0301', signal: CAS });
    fireEvent.click(shown().getAllByRole('button').find((b) => /ICD-PHY-0302-F1/.test(b.textContent!))!);
    expect(within(screen.getByRole('group', { name: 'Frames by bus' })).getByRole('button', { name: 'A429-TX3' }).getAttribute('aria-pressed')).toBe('true');
    act(() => navigate('signals'));
    press('Go back');
    expect(title()).toBe('[Calibrated Airspeed]');
    expect(address().target).toMatchObject({ frame: 'ICD-PHY-0302-F1', signal: CAS });
  });
  it('stays with its message when the page was opened without one', () => {
    open('messages');
    fireEvent.click(row(MACH).querySelectorAll('td')[1]);
    expect(address()).toMatchObject({ param: undefined, target: { message: AIR, signal: MACH } });
    act(() => store.update((p) => ({ ...p, messages: p.messages.filter((m) => m.id !== AIR) })));
    expect(screen.getByRole('alert').textContent).toMatch(/ICD-MSG-0142 is no longer in this project/);
    expect(title()).toBe('[Mach]');
  });
  it('shows nothing for spare bits', () => {
    open('messages', AIR, { realization: 'ICD-PHY-0301', signal: MACH });
    const spare = within(screen.getByRole('group', { name: 'Payload map' })).queryAllByRole('button', { name: /spare/i })[0];
    if (!spare) throw new Error('The sample has no spare bits.');
    fireEvent.click(spare);
    expect(title()).toBeUndefined();
    expect(spare.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('a narrow editor', () => {
  it('opens a route in the drawer, and closes back to the cell', async () => {
    vi.stubGlobal('innerWidth', 600);
    open('routing');
    fireEvent.click(within(screen.getByRole('grid')).getByRole('button', { name: /^FCC-A is a receiver of AirData_Status/ }));
    expect(screen.getByRole('dialog', { name: 'Properties' })).toBeTruthy();
    press('Close properties');
    await waitFor(() => expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^FCC-A is a receiver of AirData_Status/));
    vi.unstubAllGlobals();
  });
  it('closes the drawer when the keyboard goes on to the page beneath it, and not within it or to the bars', () => {
    vi.stubGlobal('innerWidth', 600);
    open('routing');
    fireEvent.click(within(screen.getByRole('grid')).getByRole('button', { name: /^FCC-A is a receiver of AirData_Status/ }));
    const drawer = screen.getByRole('dialog', { name: 'Properties' });
    act(() => within(drawer).getByRole('link', { name: 'Open the message' }).focus());
    act(() => within(drawer).getByRole('button', { name: 'Close properties' }).focus());
    act(() => screen.getByRole('button', { name: 'Details' }).focus());
    expect(drawer.hidden).toBe(false);
    act(() => within(drawer).getByRole('button', { name: 'Close properties' }).focus());
    act(() => screen.getByRole('button', { name: 'Edit' }).focus());
    expect(drawer.hidden).toBe(true);
    expect((document.activeElement as HTMLElement).textContent).toBe('Edit');
    vi.unstubAllGlobals();
  });
});

describe('an LRU or bus in an address', () => {
  it('is found by permanent ID and by name, pinned by ID, and missed once it is gone', () => {
    const p = sampleProject();
    const [d, b] = [p.devices[0], p.buses[0]];
    for (const target of [{ device: d.uid!, bus: b.id }, { device: d.id, bus: b.name }]) {
      expect(missingParts(p, { screen: 'topology', target })).toEqual([]);
      expect(currentRoute(p, { screen: 'topology', target }).target).toEqual({ device: d.id, bus: b.name });
      expect(pinnedRoute(p, { screen: 'topology', target }).target).toEqual({ device: d.uid, bus: b.id });
    }
    expect(missingParts({ ...p, devices: [] }, { screen: 'topology', target: { device: d.uid! } }).map((x) => x.kind)).toEqual(['device']);
  });
});

describe('guided workflows', () => {
  it('select nothing in the panel, whatever their address names', () => {
    const p = sampleProject();
    expect(selectedOn({ screen: 'messages', param: ADD_MESSAGE, target: { signal: MACH } }, p)).toBeUndefined();
    expect(selectedOn({ screen: 'messages', param: AIR, target: { signal: MACH } }, p)).toMatchObject({ id: MACH });
  });
  it('have a name in the path, and a step back to the list', () => {
    const p = sampleProject();
    const labels = (param: string, at: ScreenId) => crumbsOf(p, { screen: at, param }).map((c) => c.label);
    expect(labels('add:lru', 'devices')).toEqual(['LRU catalogue', 'Adding an LRU']);
    expect(labels('add:bus', 'buses')).toEqual(['Buses', 'Adding a bus']);
    expect(labels('add-signal', 'signals')).toEqual(['Signal catalogue', 'Adding a signal']);
    open('devices');
    act(() => navigate('devices', 'add:lru'));
    expect(window.location.hash).toBe('#/devices/add%3Alru');
    press('Go back');
    expect(screen.getByRole('heading', { level: 1, name: 'LRU catalogue' })).toBeTruthy();
    press('Go forward');
    expect(address().param).toBe('add:lru');
  });
});
