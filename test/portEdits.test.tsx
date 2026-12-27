import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { portNames, renamePort } from '../src/webview/lib/busEdit';
import { runChecks } from '../src/webview/lib/checks';
import { installType, saveType } from '../src/webview/lib/interfaces';
import { endpointsOf } from '../src/webview/lib/ports';
import { navigate } from '../src/webview/lib/router';
import { emptyProject } from '../src/webview/model/empty';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { DeviceType, Project } from '../src/webview/model/types';

/* Issue #248: adding, renaming and removing the ports of an LRU on its own page. */

let store: ReturnType<typeof useProject>;
const Peek = () => { store = useProject(); return null; };
const open = (id: string, p = sampleProject()) => {
  act(() => navigate('devices', id));
  render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const ports = (id: string) => store.project.devices.find((d) => d.id === id)!.ports;
const endOf = (p: Project, id: string, name: string) => endpointsOf(p, p.devices.find((d) => d.id === id)!).find((e) => e.name === name)!;

beforeEach(() => { window.scrollTo = () => {}; });
afterEach(cleanup);

describe('the ports of an LRU without a type', () => {
  it('adds a port that is wired to a bus, as one step, and offers a name for it', () => {
    open('EICAS');
    press('Add port');
    set('Bus', 'CAN-A');
    expect((screen.getByLabelText('Port name') as HTMLInputElement).value).toBe('CAN1');
    expect(screen.queryByLabelText('Direction')).toBeNull();
    press('Add');
    expect(ports('EICAS').at(-1)).toEqual({ name: 'CAN1', bus: 'CAN-A' });
    expect(store.edits).toBe(1);
    expect(screen.getByText('CAN1 was added and is wired to CAN-A.')).toBeTruthy();
  });

  it('asks which way the port works on a bus with one transmitter, and refuses a second one', () => {
    open('ADC-1');
    press('Add port');
    set('Bus', 'A429-TX3');
    set('Direction', 'Transmitter');
    press('Add');
    expect(screen.getByRole('alert').textContent).toMatch(/already has a transmitter/);
    set('Direction', 'Receiver');
    press('Add');
    expect(ports('ADC-1').at(-1)).toMatchObject({ bus: 'A429-TX3', role: 'Receiver' });
  });

  it('says where a bus is made when there is none', () => {
    open('EICAS', { ...emptyProject(), devices: [{ ...sampleProject().devices.find((d) => d.id === 'EICAS')!, ports: [] }] });
    press('Add port');
    expect(screen.getByText(/there is none yet/).textContent).toContain('Connections');
  });

  it('renames a port, not to the name of another, and Escape closes the form', () => {
    open('EICAS');
    press('Rename ETH2');
    set('New name of ETH2', 'a429 rx1');
    press('Rename');
    expect(screen.getByRole('alert').textContent).toBe('EICAS already has a port named a429 rx1.');
    fireEvent.keyDown(screen.getByLabelText('New name of ETH2'), { key: 'Escape' });
    expect(screen.queryByLabelText('New name of ETH2')).toBeNull();
    press('Rename ETH2');
    set('New name of ETH2', 'ETH5');
    press('Rename');
    expect(ports('EICAS')[1]).toEqual({ name: 'ETH5', bus: 'ETH-AV1' });
  });

  it('shows what stops being delivered before a port is removed', () => {
    open('FCC-A');
    const before = ports('FCC-A').length;
    press('Remove CAN1');
    const box = within(screen.getByRole('group', { name: 'Remove CAN1' }));
    expect(box.getByText(/AirData_Status to FCC-A/).textContent).toMatch(/no longer on CAN-A/);
    fireEvent.click(box.getByRole('button', { name: 'Cancel' }));
    expect(ports('FCC-A')).toHaveLength(before);
    press('Remove CAN1');
    press('Remove');
    expect(ports('FCC-A').some((x) => x.name === 'CAN1')).toBe(false);
    expect(store.edits).toBe(1);
  });
});

it('renames the port at the ends of the analog channels too, so that no finding comes of it', () => {
  const p = sampleProject();
  const ends = (q: Project) => q.realizations.flatMap((r) => r.channels ?? []).flatMap((c) => [c.source, ...c.receivers]).filter((e) => e.device === 'DCU').map((e) => e.port);
  expect(ends(p)).toContain('AIN3');
  const next = renamePort(p, endOf(p, 'DCU', 'AIN3'), 'AIN9');
  expect(ends(next)).not.toContain('AIN3');
  expect(ends(next)).toContain('AIN9');
  const errors = (q: Project) => runChecks(q).findings.filter((f) => f.level === 'Error').length;
  expect(errors(next)).toBe(errors(p));
});

const fcc: DeviceType = { id: 'FCC', name: 'Flight computer', ports: [
  { id: 'CAN1', protocol: 'CAN', direction: 'Bidirectional', rates: [500_000] }, { id: 'CAN2', protocol: 'CAN', direction: 'Bidirectional', rates: [500_000] }, { id: 'TX2', protocol: 'ARINC 429', direction: 'Transmit' }] };
describe('the ports of an LRU with a type', () => {
  const p = () => installType(saveType(sampleProject(), fcc), 'FCC-A', 'FCC');
  it('says in one sentence where they are changed, and leads there', () => {
    open('FCC-A', p());
    expect(screen.queryByRole('button', { name: 'Add port' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Rename CAN1' })).toBeNull();
    expect(screen.getByText(/These are the ports of LRU type Flight computer/)).toBeTruthy();
    press('Edit the ports in type Flight computer');
    expect(screen.getByRole('button', { name: 'Remove CAN1 from the type' })).toBeTruthy();
  });

  it('offers only free ports of the type for a bus', () => {
    expect(portNames(p(), 'FCC-A', 'CAN-A')).toEqual(['CAN2']);
    expect(portNames(p(), 'FCC-A', 'ETH-AV1')).toEqual([]);
    expect(portNames(sampleProject(), 'EICAS', 'CAN-A')).toEqual(['CAN1']);
    expect(portNames(sampleProject(), 'FCC-A', 'CAN-A')).toEqual(['CAN2']);
  });
});
