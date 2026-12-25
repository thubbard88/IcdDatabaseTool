import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { installType, saveType, wirePort } from '../src/webview/lib/interfaces';
import { endpointsOf } from '../src/webview/lib/ports';
import { setPanel } from '../src/webview/lib/panel';
import { navigate, SCREENS, type Target } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { DeviceType, Project } from '../src/webview/model/types';

const MODE = 'ICD-MSG-0150';
const AIR = 'ICD-MSG-0142';
let store: ReturnType<typeof useProject>;
function Peek() { store = useProject(); return null; }
const open = (p: Project, screenId: 'routing' | 'devices', param?: string, target?: Target) => {
  act(() => navigate(screenId, param, target));
  return render(<ProjectProvider initial={p}><Peek /><Shell /></ProjectProvider>);
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const device = (id: string) => store.project.devices.find((d) => d.id === id)!;

/** FCC-A and EICAS have spare, compatible A429 ports. FCC-B shares FCC-A's type. */
function spares(): Project {
  const rates = [12_500, 100_000];
  const fcc: DeviceType = { id: 'FCC', name: 'FCC', ports: [
    { id: 'CAN1', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [500_000] },
    { id: 'CAN2', protocol: 'CAN', variant: 'CAN 2.0B', direction: 'Bidirectional', rates: [125_000] },
    { id: 'TX2', protocol: 'ARINC 429', direction: 'Transmit', rates }] };
  const eicas: DeviceType = { id: 'EICAS', name: 'Display', ports: [
    { id: 'A429 RX1', protocol: 'ARINC 429', direction: 'Receive', rates }, { id: 'RX3', protocol: 'ARINC 429', direction: 'Receive', rates },
    { id: 'ETH2', protocol: 'Ethernet', direction: 'Bidirectional', rates: [100_000_000] }] };
  let p = saveType(saveType(sampleProject(), fcc), eicas);
  for (const [d, t] of [['FCC-A', 'FCC'], ['FCC-B', 'FCC'], ['EICAS', 'EICAS']]) p = installType(p, d, t);
  return p;
}

beforeEach(() => { window.scrollTo = () => {}; setPanel({ collapsed: false }); });
afterEach(cleanup);

describe('routing inspector', () => {
  it('opens without changing the role or the project', () => {
    open(sampleProject(), 'routing');
    press('FCC-A receives AirData_Status on CAN-A. Delivered, capabilities not confirmed');
    expect(screen.getByRole('heading', { name: 'AirData_Status at FCC-A' })).toBeTruthy();
    expect(screen.getByText(/ADC-1 CAN1 → CAN-A → FCC-A CAN1, as ICD-PHY-0301/)).toBeTruthy();
    expect(store.dirty).toBe(false);
    press('Collapse properties');
    expect(document.activeElement).toBe(button(/^FCC-A receives AirData_Status/));
  });

  it('proposes a connection, previews it, and applies it as one step', () => {
    open(spares(), 'routing');
    press('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Not delivered yet');
    const panel = within(screen.getByRole('region', { name: 'FCC_ModeCmd at EICAS' }));
    expect(panel.getAllByText(/EICAS has no CAN port that can receive/)[0].textContent).toMatch(/FCC-A CAN1 on CAN-A/);
    fireEvent.click(panel.getByRole('button', { name: 'FCC-A TX2 → EICAS RX3 over new bus A429-A' }));
    const preview = within(screen.getByRole('group', { name: 'Preview of the connection' }));
    expect(preview.getByText(/FCC_ModeCmd to EICAS: Not delivered yet becomes delivered/)).toBeTruthy();
    expect(store.dirty).toBe(false);
    expect(button('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Not delivered yet')).toBeTruthy();

    // Review only looks at it.
    expect((preview.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    press('Edit');
    fireEvent.click(preview.getByRole('button', { name: 'Apply' }));
    expect(button('EICAS receives FCC_ModeCmd on A429-A. Delivered')).toBeTruthy();
    expect(store.edits).toBe(1);
    expect(device('FCC-B').ports.some((x) => x.portId === 'TX2')).toBe(false);
    act(() => store.undo());
    expect(button('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Not delivered yet')).toBeTruthy();
    expect(store.project.buses).toHaveLength(7);
  });

  it('wiring without the message leaves it unrealized', () => {
    open(spares(), 'routing');
    press('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Not delivered yet');
    press('FCC-A TX2 → EICAS RX3 over new bus A429-A');
    fireEvent.click(screen.getByLabelText(/Also assign the message/));
    press('Edit');
    press('Apply');
    expect(button('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Not delivered yet')).toBeTruthy();
    expect(screen.getByText('Assign the message to A429-A.')).toBeTruthy();
  });

  it('makes no receiver where there is no hardware, and says why (#311)', () => {
    const p = { ...sampleProject(), devices: sampleProject().devices.map((d) => ({ ...d, ports: [] })) };
    open(p, 'routing');
    press('Edit');
    press('DCU no role AirData_Status');
    press('Receive');
    // The matrix leads to Receives (issue 307), and the reason is said there.
    expect(screen.getByText('Receivers are chosen on Receives of DCU.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('link', { name: 'Open DCU › Receives' })[0]);
    expect(screen.getAllByText(/DCU is not connected to ADC-1|cannot be a receiver of AirData_Status|has no .*port/).length).toBeGreaterThan(0);
    for (const box of screen.queryAllByRole('checkbox', { name: /^Subscribe to AirData_Status/ })) expect((box as HTMLInputElement).disabled).toBe(true);
    expect(store.project).toEqual(p);
  });
});

describe('links into the matrix', () => {
  it('open and focus the cell', () => {
    open(sampleProject(), 'routing', MODE, { receiver: 'EICAS' });
    expect(screen.getByRole('region', { name: 'FCC_ModeCmd at EICAS' })).toBeTruthy();
    expect(document.activeElement).toBe(button('EICAS receives FCC_ModeCmd, pending: no wiring carries it. Unknown'));
    act(() => navigate('routing', AIR, { publisher: 'ADC-1' }));
    expect(document.activeElement).toBe(button('ADC-1 publishes AirData_Status on CAN-A and A429-TX3'));
    act(() => navigate('routing', AIR, { realization: 'ICD-PHY-0302' }));
    expect(screen.getByText(/the one linked to/)).toBeTruthy();
  });
  it.each<[string, string, Target, RegExp]>([
    ['a message', 'GONE', { receiver: 'EICAS' }, /Message GONE no longer exists/],
    ['an LRU', MODE, { receiver: 'GONE' }, /GONE is no longer an LRU/],
    ['a role', MODE, { receiver: 'DCU' }, /DCU is no longer a receiver of FCC_ModeCmd/],
    ['a realization', MODE, { realization: 'GONE' }, /GONE no longer exists/],
  ])('say so when %s has gone', (_, param, target, text) => {
    open(sampleProject(), 'routing', param, target);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe('interfaces on LRUs', () => {
  it('wires one installation, and refuses what is not possible with the reason', () => {
    open(spares(), 'devices', 'FCC-A');
    const before = device('FCC-B');
    choose('Bus for CAN2', 'CAN-A');
    expect(screen.getByRole('alert').textContent).toMatch(/CAN2 was not wired to CAN-A. CAN-A runs at 500 kbit\/s, but FCC-A CAN2 supports only 125 kbit\/s/);
    choose('Bus for TX2', 'A429-TX3');
    expect(screen.getByRole('alert').textContent).toMatch(/already has a transmitter, ADC-1 A429 TX3/);
    expect(store.dirty).toBe(false);
    choose('Bus for CAN1', '');
    expect(screen.queryByRole('alert')).toBeNull();
    // It has its ID, as the variables that were for it say it now.
    expect(device('FCC-A').ports[0]).toEqual({ id: 'P1', name: 'CAN1', bus: '', portId: 'CAN1' });
    choose('Bus for CAN1', 'CAN-A');
    expect(device('FCC-A').ports[0].bus).toBe('CAN-A');
    expect(device('FCC-B')).toBe(before);
    expect(store.edits).toBe(2);
  });

  it('defines a type from existing ports without changing what is delivered, then undoes it', () => {
    open(sampleProject(), 'devices', 'EICAS');
    press('Define a type from these ports');
    press('Fill blanks from current wiring');
    expect((screen.getByLabelText('Supported rates of A429 RX1') as HTMLInputElement).value).toBe('100 kbit/s');
    expect(store.dirty).toBe(false);
    press('Preview changes');
    expect(screen.getByText('EICAS will be of this type.')).toBeTruthy();
    expect(screen.getByText('No subscription is delivered differently.')).toBeTruthy();
    press('Apply');
    expect(store.edits).toBe(1);
    expect(device('EICAS').ports.map((x) => x.portId)).toEqual(['A429 RX1', 'ETH2']);
    expect(screen.getAllByText('Confirmed')).toHaveLength(2);
    act(() => store.undo());
    expect(store.project.deviceTypes).toBeUndefined();
  });

  it('previews every installation before a port is removed, then offers repair', () => {
    open(spares(), 'devices', 'FCC-A');
    press('Edit this type');
    press('Remove CAN1 from the type');
    press('Preview changes');
    const effect = within(screen.getByRole('group', { name: 'Effect of the change' }));
    expect(effect.getByText('2 LRUs affected:')).toBeTruthy();
    expect(effect.getAllByText(/CAN1, wired to CAN-A, will refer to a port that no longer exists/)).toHaveLength(2);
    expect(effect.getByText(/AirData_Status to FCC-B: Delivered becomes unknown/)).toBeTruthy();
    expect(store.dirty).toBe(false);
    fireEvent.click(effect.getByRole('button', { name: 'Apply to 2 LRUs' }));
    expect(device('FCC-B').ports[0]).toEqual({ name: 'CAN1', bus: 'CAN-A', portId: 'CAN1' });
    expect(screen.getByText(/Not in the LRU type/)).toBeTruthy();
    choose('Match CAN1 to', 'CAN2');
    expect(device('FCC-A').ports[0].portId).toBe('CAN2');
  });

  it('says when the LRU does not exist, and leads to the others', () => {
    open(sampleProject(), 'devices', 'GONE');
    expect(screen.getByText(/GONE is not an LRU in this project/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'Place in the workbench' })).getByRole('link', { name: 'Installed LRUs' }));
    fireEvent.click(screen.getByRole('link', { name: 'DCU' }));
    expect(screen.getByText('DCU · ports')).toBeTruthy();
  });
});

it('every screen opens with ports that are not wired', () => {
  let p = spares();
  p = wirePort(p, endpointsOf(p, p.devices.find((d) => d.id === 'FCC-A')!)[0], '');
  expect(p.devices.find((d) => d.id === 'FCC-A')!.ports[0].bus).toBe('');
  for (const s of SCREENS) {
    act(() => navigate(s.id));
    expect(() => render(<ProjectProvider initial={p}><Shell /></ProjectProvider>), s.id).not.toThrow();
    cleanup();
  }
});
