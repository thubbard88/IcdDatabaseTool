import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { addBus, attachDevice, busInUse, busNameProblem, parseBitRate, parsePercent, removeBus, setBusSetting, suggestBusName } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { topology } from '../src/webview/lib/topology';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { Buses } from '../src/webview/screens/Buses';

describe('bus editing', () => {
  const p = sampleProject();

  it('reads speeds and percentages as typed', () => {
    expect(parseBitRate('500 kbit/s')).toBe(500_000);
    expect(parseBitRate('High, 100 kbit/s')).toBe(100_000);
    expect(parseBitRate('12.5 kbps')).toBe(12_500);
    expect(parseBitRate('1 Mbit/s')).toBe(1_000_000);
    expect(parseBitRate('100BASE-TX')).toBe(100_000_000);
    expect(parseBitRate('115200')).toBe(115_200);
    expect(parseBitRate('115,200 baud')).toBe(115_200);
    expect(parseBitRate('fast')).toBeUndefined();
    expect(parsePercent('50%')).toBe(50);
    expect(parsePercent('0')).toBeUndefined();
    expect(parsePercent('120')).toBeUndefined();
  });

  it('suggests a free name and rejects a taken or malformed one', () => {
    expect(suggestBusName(p, 'CAN')).toBe('CAN-B');
    expect(busNameProblem(p, 'can-a')).toMatch(/already exists/);
    expect(busNameProblem(p, '')).toMatch(/name/);
    expect(busNameProblem(p, 'CAN B')).toMatch(/letters/);
    expect(busNameProblem(p, 'CAN-B')).toBeUndefined();
  });

  it('adds a draft bus with a new ID, protocol defaults, and a place on the diagram', () => {
    const q = addBus(p, 'CAN-B', 'CAN');
    const bus = q.buses.find((b) => b.name === 'CAN-B')!;
    expect(bus).toMatchObject({ protocol: 'CAN', bitRate: 500_000, loadLimitPct: 50, draft: true, kind: 'CAN, 500 kbit/s' });
    expect(p.buses.some((b) => b.id === bus.id)).toBe(false);
    expect(bus.id).toMatch(/^ICD-BUS-\d{6}$/);
    expect(busLoad(q, bus).pct).toBe(0);
    expect(() => topology(q)).not.toThrow();
    expect(addBus(q, 'CAN-B', 'CAN')).toBe(q);
    // Survives the JSON files.
    expect(named(fromFiles(JSON.parse(JSON.stringify(toFiles(q))))).buses.find((b) => b.name === 'CAN-B')).toEqual(bus);
  });

  it('changing the speed or load limit changes the calculations; after unreadable text the speed is not known', () => {
    const before = busLoad(p, p.buses.find((b) => b.name === 'CAN-A')!).pct;
    const q = setBusSetting(p, 'CAN-A', 'Bit rate', '250 kbit/s');
    const bus = q.buses.find((b) => b.name === 'CAN-A')!;
    expect(bus.bitRate).toBe(250_000);
    expect(bus.kind).toBe('CAN, 250 kbit/s');
    expect(busLoad(q, bus).pct).toBeCloseTo(before * 2, 5);
    const bad = setBusSetting(q, 'CAN-A', 'Bit rate', 'fast');
    // The last speed that could be read is not used in its place (#41).
    expect(bad.buses.find((b) => b.name === 'CAN-A')!.bitRate).toBeUndefined();
    expect(bad.buses.find((b) => b.name === 'CAN-A')!.kind).toBe('CAN');
    expect(bad.buses.find((b) => b.name === 'CAN-A')!.settings.find(([l]) => l === 'Bit rate')![1]).toBe('fast');
    expect(setBusSetting(p, 'CAN-A', 'Load limit', '10%').buses.find((b) => b.name === 'CAN-A')!.loadLimitPct).toBe(10);
  });

  it('attaches a device through a new port, and deletes only a bus nothing depends on', () => {
    let q = addBus(p, 'CAN-B', 'CAN');
    q = attachDevice(q, 'CAN-B', 'FCC-A', 'CAN2');
    expect(q.devices.find((d) => d.id === 'FCC-A')!.ports.at(-1)).toEqual({ name: 'CAN2', bus: 'CAN-B' });
    expect(attachDevice(q, 'CAN-B', 'FCC-B', '')).toBe(q);
    expect(busInUse(q, 'CAN-B')).toEqual(['1 device is attached']);
    expect(removeBus(q, 'CAN-B')).toBe(q);
    expect(busInUse(p, 'CAN-A').length).toBeGreaterThan(0);
    expect(removeBus(addBus(p, 'CAN-B', 'CAN'), 'CAN-B').buses.map((b) => b.name)).toEqual(p.buses.map((b) => b.name));
  });
});

describe('Buses screen editing', () => {
  let current: Project;
  function Spy() {
    current = useProject().project;
    return null;
  }
  beforeEach(() => {
    render(<ProjectProvider><Spy /><Buses /></ProjectProvider>);
  });

  it('adds a bus, edits its speed, attaches and detaches a device, and deletes it', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add bus or link' }));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('CAN-B');
    fireEvent.change(screen.getByLabelText('Protocol'), { target: { value: 'ARINC 429' } });
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('A429-A');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'CAN-A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bus' }));
    expect(screen.getByRole('alert').textContent).toMatch(/already exists/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'A429-TX9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bus' }));

    // The new bus is selected and listed.
    expect(screen.getByRole('heading', { name: 'A429-TX9 · settings' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Buses' })).getByRole('button', { name: /A429-TX9/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('No devices are attached. A link needs at least two.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: 'Low, 12.5 kbit/s' } });
    expect(current.buses.find((b) => b.name === 'A429-TX9')).toMatchObject({ bitRate: 12_500, kind: 'ARINC 429, low speed' });
    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: 'slow' } });
    expect(screen.getByRole('alert').textContent).toMatch(/Enter a speed/);
    fireEvent.change(screen.getByLabelText('Speed'), { target: { value: 'Low, 12.5 kbit/s' } });

    fireEvent.click(screen.getByRole('button', { name: 'Attach device' }));
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Name the port/);
    fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'DCU' } });
    fireEvent.change(screen.getByLabelText('Port on the device'), { target: { value: 'A429-TX1' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'Transmitter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    expect(current.devices.find((d) => d.id === 'DCU')!.ports.at(-1)).toEqual({ name: 'A429-TX1', bus: 'A429-TX9', role: 'Transmitter' });
    expect(screen.getByText(/Only one device is attached/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Delete bus' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Detach DCU from A429-TX9' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete bus' }));
    expect(current.buses.some((b) => b.name === 'A429-TX9')).toBe(false);
    expect(screen.queryByRole('heading', { name: 'A429-TX9 · settings' })).toBeNull();
  });

  it('cannot delete a bus that carries messages', () => {
    const del = screen.getByRole('button', { name: 'Delete bus' }) as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    expect(del.title).toMatch(/Cannot delete/);
  });
});
