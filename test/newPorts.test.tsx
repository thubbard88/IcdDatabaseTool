// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { busGuide } from '../src/webview/lib/addBusSession';
import { aPort, newPort } from '../src/webview/lib/newPort';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Bus, PortType, Project } from '../src/webview/model/types';

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
beforeEach(() => { busGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); busGuide.end(); vi.restoreAllMocks(); });

const TYPE = 'ICD-LRU-0901';
/** Two LRUs of one hardware that has only a discrete port, and the sample beside them. */
function project(): Project {
  const p = sampleProject();
  const lru = (id: string, uid: string) => ({ id, uid, title: 'Display', typeId: TYPE, ports: [], diagram: { x: 0, y: 0 } });
  return { ...p, deviceTypes: [...(p.deviceTypes ?? []), { id: TYPE, name: 'Display', ports: [{ id: 'DISC1', protocol: 'Discrete' }] }], devices: [...p.devices, lru('DISP-1', 'ICD-DEV-0901'), lru('DISP-2', 'ICD-DEV-0902')] };
}
const open = () => { window.location.hash = '#/buses'; render(<ProjectProvider initial={project()}><Spy /><Shell /></ProjectProvider>); };
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
const set = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const portsOf = (id: string) => store.project.devices.find((d) => d.id === id)!.ports.map(({ name, bus, portId }) => ({ name, bus, portId }));
const hardware = () => store.project.deviceTypes!.find((t) => t.id === TYPE)!.ports.filter((x) => x.id !== 'DISC1');

describe('a new port', () => {
  const bus = (protocol: string, more: Partial<Bus> = {}) => ({ protocol, settings: [], ...more }) as unknown as Bus;
  const port = (id: string, direction: PortType['direction'], protocol = 'ARINC 429'): PortType => ({ id, protocol, direction });
  it('is called after those that are like it, and takes the rate and variant of the bus', () => {
    expect(newPort(bus('CAN', { bitRate: 250_000, settings: [['Variant', 'Classic CAN 2.0']] }), 'Receive', [port('CAN1', 'Bidirectional', 'CAN')])).toEqual({ id: 'CAN2', protocol: 'CAN', variant: 'Classic CAN 2.0', direction: 'Receive', rates: [250_000] });
    expect(newPort(bus('ARINC 429'), 'Receive', [port('TX1', 'Transmit'), port('RX1', 'Receive')]).id).toBe('RX2');
    expect(newPort(bus('ARINC 429'), 'Receive', [port('TX1', 'Transmit')]).id).toBe('ARINC429 RX1');
  });
  it('keeps the number apart from a protocol that ends in one', () => {
    expect(newPort(bus('RS-422'), 'Bidirectional', []).id).toBe('RS422 1');
    expect(['CAN', 'ARINC 429', 'RS-422', 'Ethernet'].map(aPort)).toEqual(['a CAN port', 'an ARINC 429 port', 'an RS-422 port', 'an Ethernet port']);
  });
  it('never has a name that the LRU uses, in any case of letters', () => {
    expect(newPort(bus('CAN'), 'Receive', [port('CAN1', 'Receive', 'CAN')], ['can2']).id).toBe('CAN3');
  });
});

describe('the bus wizard', () => {
  it('adds the port and wires it with one click, and the next LRU of the hardware has it too', () => {
    open();
    press('Add bus');
    set('Protocol', 'CAN'); set('Name', 'CAN-X');
    press('Continue');
    press('Add a CAN port for CAN-X to DISP-1');
    expect(screen.getByRole('group', { name: 'New port of DISP-1 for CAN-X' }).textContent).toMatch(/^New port CAN1 on CAN-X: CAN, Bidirectional, 500 kbit\/s\. DISP-2 is the same hardware and gets it too\./);
    expect(screen.getByRole('heading', { name: 'DISP-1' })).toBeTruthy();
    expect(screen.queryByText(/used as it is/)).toBeNull();
    // The other one has it free now, and takes it with a tick.
    fireEvent.click(within(screen.getByRole('group', { name: 'DISP-2' })).getByRole('checkbox', { name: /^CAN1/ }));
    press('Change CAN1 of DISP-1');
    set('Port name', 'CAN-IN');
    press('Continue'); press('Continue to review');
    const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
    if (accept) fireEvent.click(accept);
    press('Apply to working copy');
    for (const id of ['DISP-1', 'DISP-2']) expect(portsOf(id)).toEqual([{ name: 'CAN-IN', bus: 'CAN-X', portId: 'CAN-IN' }]);
    expect(hardware()).toHaveLength(1);
    expect(store.edits).toBe(1);
  });
  it('keeps the line while the name is wrong, and takes the wire back with the port', () => {
    open();
    press('Add bus');
    set('Protocol', 'CAN'); set('Name', 'CAN-X');
    press('Continue');
    press('Add a CAN port for CAN-X to DISP-1');
    press('Change CAN1 of DISP-1');
    set('Port name', 'disc1');
    expect(screen.getByText('Display has a port disc1 already. Give the new one another name.')).toBeTruthy();
    set('Port name', 'CAN7');
    expect(screen.queryByText(/another name\.$/)).toBeNull();
    press('Take back CAN7 of DISP-1');
    expect(busGuide.current()!.draft).toMatchObject({ staged: [], wires: [] });
  });
  it('makes the first port of an ARINC 429 bus the one that sends, and the next one receive', () => {
    open();
    press('Add bus');
    set('Protocol', 'ARINC 429'); set('Name', 'A429-X');
    press('Continue');
    press('Add an ARINC 429 port for A429-X to DISP-1');
    press('Add an ARINC 429 port for A429-X to DISP-2');
    expect(busGuide.current()!.draft.staged.map((e) => (e.kind === 'port' ? [e.port.id, e.port.direction] : []))).toEqual([['ARINC429 TX1', 'Transmit'], ['ARINC429 RX1', 'Receive']]);
  });
});

describe('Add connection', () => {
  const start = () => { open(); press('Add connection'); set('From LRU', 'DISP-1'); set('Connect to', store.project.buses.find((b) => b.protocol === 'CAN')!.name); };
  it('adds the port that is missing, by the name in the box, in one edit', () => {
    start();
    const bus = store.project.buses.find((b) => b.protocol === 'CAN')!.name;
    press('Add a CAN port to DISP-1');
    expect(screen.getByText(/DISP-2 is the same hardware and gets it too/)).toBeTruthy();
    set('From port', 'CAN-IN');
    press('Add connection');
    expect(portsOf('DISP-1')).toEqual([{ name: 'CAN-IN', bus, portId: 'CAN-IN' }]);
    expect(portsOf('DISP-2')).toEqual([]);
    expect(hardware()).toMatchObject([{ id: 'CAN-IN', protocol: 'CAN', direction: 'Bidirectional' }]);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(hardware()).toEqual([]);
  });
  it('offers none where a free port fits', () => {
    open();
    act(() => store.update((p) => ({ ...p, deviceTypes: p.deviceTypes!.map((t) => (t.id === TYPE ? { ...t, ports: [...t.ports, { id: 'CAN1', protocol: 'CAN' }] } : t)) })));
    press('Add connection'); set('From LRU', 'DISP-1'); set('Connect to', store.project.buses.find((b) => b.protocol === 'CAN')!.name);
    expect(screen.queryByRole('button', { name: /^Add an? .* port to/ })).toBeNull();
  });
});
