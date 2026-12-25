import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { coverage } from '../src/webview/lib/coverage';
import { addDevice } from '../src/webview/lib/deviceEdit';
import { arrangeDevices, DEFAULT_DEVICE_VIEW, deviceRows, type DeviceView } from '../src/webview/lib/deviceCatalogue';
import { rename } from '../src/webview/lib/rename';
import { roleOf } from '../src/webview/lib/routing';
import { checksOf } from '../src/webview/lib/shared';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { manyDevices } from './largeProject';

const TYPE = { id: 'ICD-LRU-0001', name: 'Flight computer', partNumber: 'P-77', revision: 'B', ports: [] };
function start(): Project {
  const q = addDevice(sampleProject(), 'SPARE', 'Shelf unit');
  const p = { ...q, deviceTypes: [TYPE], devices: q.devices.map((d) => (d.id.startsWith('FCC') ? { ...d, typeId: TYPE.id } : d)) };
  return { ...p, committed: designOf(stored(p)), commitDraft: '' };
}
const p = start();
const rows = deviceRows(p, checksOf(p).findings);
const groups = (view: Partial<DeviceView>) => arrangeDevices(rows, { ...DEFAULT_DEVICE_VIEW, ...view }, p.buses.map((b) => b.name));
const names = (view: Partial<DeviceView>) => groups(view).flatMap((g) => g.rows.map((r) => r.device.id));

describe('device rows', () => {
  it.each([['the sample', p], ['a large project', manyDevices(80, 12, 300)]])('agree with what the screens of one device work out, in %s', (_, q) => {
    const { findings } = checksOf(q);
    for (const r of deviceRows(q, findings)) {
      const id = r.device.id;
      expect({ mapped: r.mapped, total: r.signals }).toEqual(coverage(q, id));
      expect(r.sends).toEqual(q.messages.filter((m) => roleOf(q, m.id, id) === 'P'));
      expect(r.receives).toEqual(q.messages.filter((m) => roleOf(q, m.id, id) === 'S'));
      expect(r.errors).toEqual(findings.filter((f) => f.level === 'Error' && f.devices.includes(id)));
      expect(r.warnings).toEqual(findings.filter((f) => f.level === 'Warning' && f.devices.includes(id)));
    }
  });

  it('are found by name, title, type, part number, bus, message and permanent ID', () => {
    expect(names({ search: 'shelf' })).toEqual(['SPARE']);
    expect(names({ search: 'flight computer revision b' })).toEqual(['FCC-A', 'FCC-B']);
    expect(names({ search: 'p-77' })).toEqual(['FCC-A', 'FCC-B']);
    expect(names({ search: 'can-a air' })).toContain('ADC-1');
    expect(names({ search: 'AirData_Status' })).toEqual(expect.arrayContaining(['ADC-1', 'FCC-A']));
    expect(names({ search: 'icd-dev-0004' })).toEqual(['FCC-A']);
    expect(names({ search: 'nothing-like-it' })).toEqual([]);
  });

  it('are filtered by what is open', () => {
    expect(names({ filter: 'unconnected' })).toEqual(['SPARE']);
    // Those that have a rate, and those that receive nothing, are not asked for one.
    const unsampled = names({ filter: 'unsampled' });
    expect(unsampled).toContain('FCC-B');
    expect(unsampled).not.toContain('FCC-A');
    expect(unsampled).not.toContain('DCU');
    expect(unsampled).not.toContain('SPARE');
    expect(names({ filter: 'problems' })).toEqual(names({}).filter((id) => checksOf(p).findings.some((f) => f.level !== 'Info' && f.devices.includes(id))));
  });

  it('are grouped under every bus in project order, with what has none last', () => {
    const byBus = groups({ group: 'bus' });
    expect(byBus[0].title).toBe('CAN-A');
    expect(byBus.at(-1)).toMatchObject({ title: 'Not connected', rows: [{ device: { id: 'SPARE' } }] });
    expect(byBus.filter((g) => g.rows.some((r) => r.device.id === 'ADC-1')).map((g) => g.title)).toEqual(['CAN-A', 'A429-TX3']);
    expect(groups({ group: 'type' }).map((g) => g.title)).toEqual(['Flight computer, revision B', 'No LRU type']);
  });

  it('sort numbers in names by value, and keep what has no value last both ways', () => {
    const many = deviceRows(manyDevices(), []);
    const first = arrangeDevices(many, DEFAULT_DEVICE_VIEW)[0].rows.map((r) => r.device.id);
    expect(first).toHaveLength(400);
    expect(first.slice(0, 3).concat(first[9])).toEqual(['ACE-1', 'ACE-2', 'ACE-3', 'ACE-10']);
    for (const descending of [false, true]) {
      const rates = names({ sort: 'sampling', descending }).map((id) => p.devices.find((d) => d.id === id)!.sampling?.rateHz);
      const known = rates.filter((r) => r !== undefined);
      expect(known.length).toBeGreaterThan(1);
      expect(rates.slice(0, known.length)).toEqual([...known].sort((a, b) => (descending ? b - a : a - b)));
      expect(names({ sort: 'mapped', descending }).at(-1)).toBe('SPARE');
    }
  });
});

let store: ReturnType<typeof useProject>;
const Grab = () => { store = useProject(); return null; };
const go = (hash: string) => act(() => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
const open = (hash: string, q: Project = p) => { go(hash); return render(<ProjectProvider initial={q}><Grab /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
const listed = () => within(screen.getByRole('table', { name: 'Devices' })).getAllByRole('rowheader').map((x) => x.querySelector('a')?.textContent).filter(Boolean);

describe('the Devices screen', () => {
  it('keeps search, sort and grouping through a visit to a device', () => {
    open('#/devices');
    expect(listed()).toHaveLength(p.devices.length);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'flight' } });
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'type' } });
    press('Device');
    expect(listed()).toEqual(['FCC-B', 'FCC-A']);
    fireEvent.click(screen.getByRole('link', { name: 'FCC-B' }));
    expect(heading()).toBe('FCC-B');
    expect(screen.queryByRole('button', { name: 'ADC-1' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Device catalogue' }));
    expect(listed()).toEqual(['FCC-B', 'FCC-A']);
    expect(screen.getByText('2 of ' + p.devices.length + ' devices')).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), { target: { value: 'zzz' } });
    press('Clear the search and filter');
    expect(listed()).toHaveLength(p.devices.length);
  });

  it('opens by name, permanent ID, earlier name and port, and says when there is no such device', () => {
    const q = rename(p, 'devices', 'FCC-A', 'FLIGHT-1');
    for (const ref of ['FLIGHT-1', 'ICD-DEV-0004', 'FCC-A', 'FLIGHT-1%20CAN1']) {
      const { unmount } = open(`#/devices/${ref}`, q);
      expect(heading(), ref).toBe('FLIGHT-1');
      unmount();
    }
    open('#/devices/NOBODY');
    expect(screen.getByText(/NOBODY is not a device/)).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Device catalogue' }));
    expect(heading()).toBe('Device catalogue');
  });

  it('puts the focus on the sample rate for a link about a receiver', () => {
    open('#/devices/FCC-A?receiver=FCC-A');
    expect(document.activeElement).toBe(screen.getByLabelText('Sample rate, Hz'));
  });

  it('opens a new device, and after a delete returns to the catalogue and says how to undo it', () => {
    open('#/devices');
    press('Quick add: basics only');
    fireEvent.change(within(screen.getByRole('form', { name: 'Add an LRU: basics only' })).getByLabelText('Name'), { target: { value: 'NEW-1' } });
    press('Create device');
    expect(heading()).toBe('NEW-1');
    expect(screen.getByText('Created NEW-1.')).toBeTruthy();
    press('Delete NEW-1');
    press('Confirm delete');
    expect(heading()).toBe('Device catalogue');
    expect(screen.getByText(/Deleted NEW-1\. Undo brings it back/)).toBeTruthy();
    expect(listed()).not.toContain('NEW-1');
    act(() => store.undo());
    expect(listed()).toContain('NEW-1');
    expect(screen.queryByText(/Deleted NEW-1/)).toBeNull();
    // What was said about one device is not said again later.
    fireEvent.click(screen.getByRole('link', { name: 'NEW-1' }));
    expect(screen.queryByText('Created NEW-1.')).toBeNull();
  });

  it('keeps the focus on Rename, and the way back to a review, after a rename', () => {
    const finding = checksOf(p).findings.find((f) => f.devices.includes('FCC-A'))!.id;
    open(`#/devices/FCC-A?receiver=FCC-A&finding=${encodeURIComponent(finding)}`);
    press('Rename FCC-A');
    const form = screen.getByRole('form', { name: 'Rename FCC-A' });
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'FLIGHT-1' } });
    fireEvent.submit(form);
    expect(screen.getByText('Renamed FCC-A to FLIGHT-1.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename FLIGHT-1' }));
    expect(window.location.hash).toContain('finding=');
    act(() => store.undo());
    expect(heading()).toBe('FCC-A');
  });

  it('has the LRU types on the catalogue, and defines one from a device', () => {
    open('#/devices');
    expect(screen.queryByRole('table', { name: 'LRU types' })).toBeNull();
    press('LRU types');
    expect(within(screen.getByRole('table', { name: 'LRU types' })).getByText('FCC-A and FCC-B')).toBeTruthy();
    press('Edit Flight computer');
    expect(screen.getByRole('form', { name: 'Edit Flight computer' })).toBeTruthy();
    go('#/devices/DCU');
    press('Define a type from these ports');
    expect(screen.getByRole('form', { name: 'New LRU type' })).toBeTruthy();
  });

  it('chooses among hundreds of devices from a list on Software and Connectors', () => {
    const big = manyDevices(60, 12, 60);
    open('#/software', big);
    const pick = screen.getByRole('combobox', { name: 'Device' });
    fireEvent.change(pick, { target: { value: 'FCC-3' } });
    expect((pick as HTMLSelectElement).value).toBe('FCC-3');
    expect(screen.queryByRole('button', { name: 'FCC-3' })).toBeNull();
    go('#/connectors/PDU-2');
    expect((screen.getByRole('combobox', { name: 'Device' }) as HTMLSelectElement).value).toBe('PDU-2');
  });
});
