import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { FILES } from '../src/webview/lib/files';
import { Go, navigate, parseHash } from '../src/webview/lib/router';
import { sheetGuide } from '../src/webview/lib/sheets/session';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { arrangeDevices, DEFAULT_DEVICE_VIEW, deviceRows } from '../src/webview/lib/deviceCatalogue';
import { named } from '../src/storage/names';
import { editRecords } from '../src/webview/lib/editRecords';
import { unsubscribe } from '../src/webview/lib/instances/subscriptions';
import { readFile } from '../src/webview/lib/sheets/files';
import { sheetsOf, xlsxFile } from '../src/webview/lib/sheets/workbook';
import { openUnits, propose } from '../src/webview/lib/sheets/mapping';
import { UNREAD } from '../src/webview/lib/sheets/planner';
import { csvOf, plan, planCsv, utf8 } from './sheetFixture';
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
  it('stays inside its box in the drawing of the connections, however long it is', () => {
    expect(readFileSync('src/webview/components/devices/connections.css', 'utf8')).toMatch(/\.cx-flow \.whole \{[^}]*max-width: 100%[^}]*overflow-wrap: anywhere/);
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
    expect(screen.getAllByText('Unavailable', { selector: '.badge' }).map((x) => x.className)).toEqual(['badge', 'badge', 'badge']);
    expect(document.body.textContent).not.toContain('are not listed');
  });
  it('is amber, and says so in words, when a subscribed path is one of them', () => {
    const p = opened(installed());
    openLru(opened({ ...p, signals: p.signals.map((s) => (s.name === '[Mach]' ? { ...s, resolution: '0' } : s)) }));
    expect(tile().textContent).toMatch(/of them (is|are) subscribed/);
    expect(tile().className).toBe('rcv-tile rcv-open');
    expect(document.querySelectorAll('.badge.warn').length).toBeGreaterThan(0);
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

describe('a bus speed with no unit in a spreadsheet', () => {
  const BUSES = 'Name,Bus type,Speed\nCAN-Y,CAN,500\nCAN-Z,CAN,250';
  const bus = (p: Project, name: string) => p.buses.find((b) => b.name === name)!;
  const rate = (p: Project) => ['CAN-Y', 'CAN-Z'].map((n) => bus(p, n).bitRate);
  const unread = (notes: { what: string; place: string }[]) => notes.filter((n) => n.what === UNREAD).map((n) => n.place);

  it('does not stop the import, and is asked once for the column', async () => {
    const files = await csvOf({ Buses: BUSES });
    expect(openUnits(propose(files)[0], files[0].grids[0])).toEqual([]);
    const open = plan(sampleProject(), files);
    expect(open.speeds).toEqual([{ key: 'speed/0/buses', place: 'Buses', speeds: ['CAN-Y 500', 'CAN-Z 250'] }]);
    expect(rate(open.project)).toEqual([undefined, undefined]);
    expect(unread(open.notes)).toEqual(['Buses, row 2, Bit rate (bit/s)', 'Buses, row 3, Bit rate (bit/s)']);
    const chosen = plan(sampleProject(), files, { answers: { 'speed/0/buses': 'kbit/s' } });
    expect(rate(chosen.project)).toEqual([500_000, 250_000]);
    expect(unread(chosen.notes)).toEqual([]);
  });
  it('is not taken as bit/s on Bus settings either', async () => {
    const sheets = { Buses: 'Name,Bus type\nCAN-Y,CAN\nCAN-Z,CAN', 'Bus settings': 'Bus,Setting,Value\nCAN-Y,Bit rate,500\nCAN-Z,Bit rate,250000' };
    const open = await planCsv(sampleProject(), sheets);
    expect(rate(open.project)).toEqual([undefined, 250_000]);
    expect(open.speeds).toMatchObject([{ place: 'Bus settings', speeds: ['CAN-Y 500'] }]);
    expect(unread(open.notes)).toEqual(['Bus settings, row 2, Value']);
    const chosen = await planCsv(sampleProject(), sheets, { answers: { [open.speeds[0].key]: 'kbit/s' } });
    expect(rate(chosen.project)).toEqual([500_000, 250_000]);
    expect(bus(chosen.project, 'CAN-Y').settings).toContainEqual(['Bit rate', '500 kbit/s']);
  });
  it('leaves a speed that the project knows as it is', async () => {
    const p = sampleProject();
    const open = await planCsv(p, { 'Bus settings': 'Bus,Setting,Value\nCAN-A,Bit rate,250' });
    expect(bus(open.project, 'CAN-A')).toEqual(bus(p, 'CAN-A'));
    expect(unread(open.notes)).toEqual(['Bus settings, row 2, Value']);
    expect(open.speeds).toHaveLength(1);
  });
  it('is not asked where the other sheet gives the speed with its unit', async () => {
    const done = await planCsv(sampleProject(), { Buses: 'Name,Bus type,Speed\nCAN-Y,CAN,500', 'Bus settings': 'Bus,Setting,Value\nCAN-Y,Bit rate,500 kbit/s' });
    expect(done.speeds).toEqual([]);
    expect(bus(done.project, 'CAN-Y').bitRate).toBe(500_000);
  });
  it('is asked once where both sheets have it with no unit', async () => {
    const sheets = { Buses: 'Name,Bus type,Speed\nCAN-Y,CAN,500', 'Bus settings': 'Bus,Setting,Value\nCAN-Y,Bit rate,500' };
    const open = await planCsv(sampleProject(), sheets);
    expect(open.speeds.map((x) => x.place)).toEqual(['Buses']);
    expect(bus(open.project, 'CAN-Y').bitRate).toBeUndefined();
    const chosen = await planCsv(sampleProject(), sheets, { answers: { [open.speeds[0].key]: 'kbit/s' } });
    expect(bus(chosen.project, 'CAN-Y')).toMatchObject({ bitRate: 500_000, settings: [['Bit rate', '500 kbit/s']] });
    expect(unread(chosen.notes)).toEqual([]);
  });
  it.each([['500', 500], ['500 kbit/s', 500_000], ['500', undefined]] as const)('comes back from an exported file as it was: %s, %s', async (text, bitRate) => {
    const sample = sampleProject();
    const p = { ...sample, buses: sample.buses.map((b) => (b.name === 'CAN-A' ? { ...b, bitRate, settings: b.settings.map(([l, v]): [string, string] => [l, l === 'Bit rate' ? text : v]) } : b)) };
    const f = await xlsxFile('x', sheetsOf(p));
    const files = [await readFile(f.name, f.bytes as Uint8Array)];
    const same = plan(p, files);
    expect(same).toMatchObject({ speeds: [], notes: [] });
    expect(same.project).toBe(p);
    const fresh = plan(emptyProject(), files);
    // Not known there either, so it is asked.
    expect(fresh.speeds).toHaveLength(bitRate ? 0 : 1);
    expect(bus(fresh.project, 'CAN-A').bitRate).toBe(bitRate);
    expect(bus(fresh.project, 'CAN-A').settings).toEqual(bus(p, 'CAN-A').settings);
  });
  it('is not told as a new setting where the project keeps its speed', async () => {
    const sample = sampleProject();
    const p = { ...sample, buses: sample.buses.map((b) => (b.name === 'CAN-A' ? { ...b, settings: b.settings.filter(([l]) => l !== 'Bit rate') } : b)) };
    const open = await planCsv(p, { 'Bus settings': 'Bus,Setting,Value\nCAN-A,Bit rate,250' });
    expect(open.rows.map((x) => x.state)).toEqual(['same']);
    expect(bus(open.project, 'CAN-A').bitRate).toBe(500_000);
  });
  it('is said in the comparison, where the unit is chosen', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    sheetGuide.end();
    act(() => navigate('baselines', FILES));
    open(sampleProject());
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const bytes = utf8(BUSES);
    press('Import spreadsheet');
    fireEvent.change(screen.getByLabelText('Spreadsheet to import'), { target: { files: [Object.assign(new File([BUSES], 'Buses.csv'), { arrayBuffer: () => Promise.resolve(bytes.slice().buffer) })] } });
    await waitFor(() => expect(screen.queryByText('Reading…')).toBeNull());
    press('Continue');
    press('Continue');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Compare it with the project');
    fireEvent.change(screen.getByRole('combobox', { name: /^Bus speeds on Buses: CAN-Y 500, CAN-Z 250/ }), { target: { value: 'kbit/s' } });
    expect(screen.getByText('All chosen')).toBeTruthy();
    press('Continue to review');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review and apply');
    sheetGuide.end();
  });
});
