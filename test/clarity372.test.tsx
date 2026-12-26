import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { Go, parseHash } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { arrangeDevices, DEFAULT_DEVICE_VIEW, deviceRows } from '../src/webview/lib/deviceCatalogue';
import { named } from '../src/storage/names';
import { editRecords } from '../src/webview/lib/editRecords';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

/** Small points of clarity, issue 372. */

afterEach(() => { cleanup(); window.location.hash = ''; });
/** The sample with each LRU in one of two subsystems, but the last. */
const grouped = (): Project => { const p = sampleProject(); return { ...p, devices: p.devices.map((d, i) => (i === p.devices.length - 1 ? d : { ...d, subsystemId: i % 2 ? 'flight' : 'air' })) }; };
const open = (p: Project) => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
const opened = (p: Project) => named(fromFiles(toFiles(p)));
function openLru(p: Project, name = 'FCC-A') {
  window.location.hash = `#/devices/${p.devices.find((d) => d.id === name)!.uid}`;
  open(p);
}
const tile = () => screen.getByText(/^unavailable paths:/).closest('li')!;

describe('a message name', () => {
  it('is not broken at its hyphen, as no other name is', () => {
    const { getByRole } = render(<Go to="messages" param="ICD-MSG-1">FCC-1.FCC_Guidance</Go>);
    expect(getByRole('link').className).toBe('whole');
  });
});

describe('Philosophy', () => {
  it('leads to the overview on Topology', () => {
    open(grouped());
    fireEvent.click(screen.getByRole('link', { name: 'Whole aircraft by subsystem' }));
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'topology', target: { show: 'overview' } });
  });
  it('has no such link where there is no overview', () => {
    open(sampleProject());
    expect(screen.queryByRole('link', { name: 'Whole aircraft by subsystem' })).toBeNull();
  });
});

describe('the count of unavailable paths', () => {
  it('says what it means and is not amber while every subscription arrives, and shows the paths', () => {
    const p = opened(installed());
    const none = opened(p.records!.subscriptions.reduce((q, s) => editRecords(q, (d) => unsubscribe(d, s.id)).project, p));
    const unread = opened({ ...none, signals: none.signals.map((s) => (s.name === '[Mach]' ? { ...s, resolution: '0' } : s)) });
    openLru(unread);
    expect(tile().textContent).toMatch(/^3unavailable paths: a message cannot arrive that way/);
    expect(tile().className).toBe('rcv-tile');
    act(() => { fireEvent.click(within(tile()).getByRole('button', { name: 'Show unavailable paths' })); });
    expect(screen.getByRole('button', { name: 'Unavailable · 3' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(screen.getByRole('table', { name: 'Messages for FCC-A' })).getAllByRole('checkbox')).toHaveLength(3);
    expect(document.body.textContent).not.toContain('are not listed');
  });
  it('is amber, and says so in words, when a subscribed path is one of them', () => {
    const p = opened(installed());
    openLru(opened({ ...p, signals: p.signals.map((s) => (s.name === '[Mach]' ? { ...s, resolution: '0' } : s)) }));
    expect(tile().textContent).toMatch(/of them (is|are) subscribed/);
    expect(tile().className).toBe('rcv-tile rcv-open');
  });
});

describe('Installed LRUs', () => {
  const list = () => screen.getByRole('table', { name: 'LRUs' });
  const headings = () => [...list().querySelectorAll('.sig-group th')].map((x) => x.textContent);
  const openList = (p: Project) => { window.location.hash = '#/devices'; open(p); };
  it('is grouped by subsystem, in the order of the project, with those in none last', () => {
    openList(grouped());
    expect(headings()).toEqual(['Air data · 3', 'Flight controls · 3', 'No subsystem · 1']);
    fireEvent.click(within(list()).getByRole('button', { name: 'LRU' }));
    expect(headings()).toEqual(['Air data · 3', 'Flight controls · 3', 'No subsystem · 1']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fcc' } });
    expect(headings().join()).toMatch(/^(Air data|Flight controls)/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Group by' }), { target: { value: 'none' } });
    expect(headings()).toEqual([]);
  });
  it('is as before where no LRU has a subsystem', () => {
    openList(sampleProject());
    expect(headings()).toEqual([]);
    expect([...(screen.getByRole('combobox', { name: 'Group by' }) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['none', 'type', 'bus']);
  });
  it('sorts within a subsystem', () => {
    const rows = deviceRows(grouped(), []);
    const names = arrangeDevices(rows, { ...DEFAULT_DEVICE_VIEW, descending: true }, [], ['Air data', 'Flight controls'])[0].rows.map((r) => r.device.id);
    expect(names).toEqual([...names].sort().reverse());
  });
});
