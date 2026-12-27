// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/storage/names';
import { designOfStored, kept, withDesign } from '../src/storage/records';
import { Shell } from '../src/webview/App';
import { applyInstall, lookUp, missingPorts, newInstall, reviewInstall, stagedEdits, takeBack, withNewBus, withNewPorts, withReaders, type InstallDraft } from '../src/webview/lib/installLru';
import { removeDevice, wire } from '../src/webview/lib/instances/installations';
import { installGuide } from '../src/webview/lib/installLruSession';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Bus, PortType, Project } from '../src/webview/model/types';
import { done } from './instances/fixtures';
import { ADAHRS, FCC, installed } from './lruFirstFixture';
import { fromFiles, toFiles } from './present';

let store: ReturnType<typeof useProject>;
function Spy() { store = useProject(); return null; }
const saved = (p: Project) => named(fromFiles(toFiles(p)));

beforeEach(() => { installGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); window.location.hash = ''; });
afterEach(() => { cleanup(); installGuide.end(); vi.restoreAllMocks(); });

/**
 * The job of the trial: four receivers of three types, none with a port for a bus, and no bus yet. `described` leaves them
 * on their specification, whose inputs take the message at any port, and on one type. The new LRU only sends, as in the
 * trial: an input of its own without a source would be an error that has to be accepted, with one more click.
 */
function portless(described = false): Project {
  const p = installed();
  let d = designOfStored(kept(p));
  for (const x of d.devices.filter((y) => y.name!.startsWith('ADAHRS'))) d = done(removeDevice(d, x.id));
  for (const x of d.devices) for (const port of x.ports) d = done(wire(d, x.id, port.id, ''));
  const type = d.deviceTypes!.find((t) => t.id === FCC)!;
  const typeOf: Record<string, string> = described ? {} : { 'FCC-C': 'ICD-LRU-0003', 'FCC-D': 'ICD-LRU-0004' };
  return saved(withDesign(p, {
    ...d, buses: [], connectors: [], subscriptions: [],
    deviceTypes: [...d.deviceTypes!.map((t) => (t === type ? { ...t, ports: [] } : t)), ...Object.values(typeOf).map((id, i) => ({ id, name: `Display ${i + 1}`, ports: [] }))],
    devices: d.devices.map((x) => { const { interfaceRevision, ...rest } = x; return { ...rest, ports: [], typeId: typeOf[x.name!] ?? x.typeId, ...(described ? { interfaceRevision } : {}) }; }),
    interfaces: d.interfaces.map((x, i) => (i ? { ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: r.inputs.map((input) => ({ ...input, ports: [] })) })) } : { ...x, revisions: x.revisions.map((r) => ({ ...r, inputs: [] })) })),
  }));
}

/** Every click and choice is counted. What only the user knows, such as a name, is not. */
let clicks = 0;
const click = (at: HTMLElement) => { clicks++; fireEvent.click(at); };
const press = (name: string | RegExp) => click(screen.getByRole('button', { name }));
const choose = (label: string, text: string) => {
  clicks++;
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: [...select.options].find((o) => o.textContent === text)!.value } });
};
function toReceivers(p: Project) {
  act(() => navigate('descriptions', undefined, { type: ADAHRS }));
  render(<ProjectProvider initial={p}><Spy /><Shell /></ProjectProvider>);
  clicks = 0;
  press('Install it');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'ADAHRS-L' } });
  press('Continue');
  choose('A429-TX1, ARINC 429', 'New bus for this port');
  choose('CAN1, CAN', 'New bus for this port');
  press('Continue');
}
const readers = () => within(screen.getByRole('group', { name: 'Received by, AirData from ADAHRS-L' }));
const apply = () => {
  press('Continue to review');
  const accept = screen.queryByRole('checkbox', { name: /^Apply with th/ });
  if (accept) click(accept);
  press('Apply to working copy');
};
const allOn = (q: Project, devices = 5) => {
  expect(q.buses.map((b) => b.protocol).sort()).toEqual(['ARINC 429', 'CAN']);
  for (const b of q.buses) expect(q.devices.filter((x) => x.ports.some((y) => y.bus === b.name))).toHaveLength(devices);
};

describe('receivers without a port', () => {
  it('get all six with one click, and the whole install takes at most 12', () => {
    const p = portless();
    toReceivers(p);
    for (const x of ['A', 'B', 'C', 'D']) click(readers().getByRole('checkbox', { name: new RegExp(`^FCC-${x}`) }));
    press('Add all 6 missing ports');
    expect(readers().queryByRole('button', { name: /^Add / })).toBeNull();
    // Each of them in one line, once for each hardware, with whom it touches besides.
    expect(readers().getAllByRole('group', { name: /^New port of / })).toHaveLength(6);
    expect(readers().getByRole('group', { name: 'New port of FCC-A for CAN-A' }).textContent).toMatch(/^New port CAN1 on CAN-A: CAN, Receive, 500 kbit\/s\. FCC-B is the same hardware and gets it too\./);
    apply();
    expect(clicks).toBeLessThanOrEqual(12);
    allOn(store.project);
    expect(store.edits).toBe(1);
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('are given what one of a kind got with the button that ticks the rest', () => {
    toReceivers(portless(true));
    click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    press('Add both missing ports');
    press('Also Air data L of FCC-B, FCC-C and FCC-D');
    apply();
    expect(clicks).toBeLessThanOrEqual(12);
    allOn(store.project);
  });

  it('get a port for one bus alone, that can be called something else or taken back', () => {
    toReceivers(portless());
    click(readers().getByRole('checkbox', { name: /^FCC-A/ }));
    press('Add a CAN port for CAN-A to FCC-A');
    // The other path stays offered.
    expect(readers().getByRole('button', { name: /^Add an ARINC 429 port for .* to FCC-A$/ })).toBeTruthy();
    press('Change CAN1 of FCC-A');
    fireEvent.change(screen.getByLabelText('Port name'), { target: { value: '' } });
    expect(screen.getByText('Give the new port of Flight Control Computer a name.')).toBeTruthy();
    press('Continue to review');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Set what each sends and reads');
    fireEvent.change(screen.getByLabelText('Port name'), { target: { value: 'J2-CAN' } });
    press('Continue to review');
    expect(screen.getByText('New port J2-CAN on Flight Control Computer, the hardware of FCC-A and FCC-B: CAN, Receive, 500 kbit/s')).toBeTruthy();
    press('Back');
    press('Take back J2-CAN of FCC-A');
    expect(readers().getByRole('button', { name: 'Add a CAN port for CAN-A to FCC-A' })).toBeTruthy();
  });

  it('get the port named at an input that lists where it arrives, unless its specification is released', () => {
    const named = (released: boolean) => {
      const p = portless(true);
      const d = designOfStored(kept(p));
      const rx: PortType = { id: 'RX1', protocol: 'ARINC 429', direction: 'Receive', rates: [100_000] };
      return saved(withDesign(p, {
        ...d, deviceTypes: d.deviceTypes!.map((t) => (t.id === FCC ? { ...t, ports: [rx] } : t)),
        devices: d.devices.map((x) => ({ ...x, ports: [{ id: 'P1', name: 'RX1', portId: 'RX1', bus: '' }] })),
        interfaces: d.interfaces.map((x, i) => (i ? { ...x, revisions: x.revisions.map((r) => ({ ...r, ...(released ? { state: 'released' as const } : {}), inputs: r.inputs.map((input) => ({ ...input, ports: ['RX1'] })) })) } : x)),
      }));
    };
    toReceivers(named(true));
    click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    expect(readers().queryByRole('button', { name: /^Add a CAN port/ })).toBeNull();
    expect(readers().getByText(/Air data L arrives at RX1 only, and RX1 is wired to/)).toBeTruthy();
    cleanup(); installGuide.end();

    const p = named(false);
    toReceivers(p);
    click(readers().getByRole('checkbox', { name: /^FCC-A, Air data L/ }));
    press('Add a CAN port for CAN-A to FCC-A');
    expect(readers().getByRole('group', { name: 'New port of FCC-A for CAN-A' }).textContent).toContain('Air data L of FCC-700 interface 1.0 arrives there too.');
    apply();
    const inputs = designOfStored(kept(store.project)).interfaces[1].revisions[0].inputs;
    expect(inputs.map((i) => i.ports)).toEqual([['RX1', 'CAN1'], ['RX1'], ['RX1']]);
    expect(store.project.devices.find((x) => x.id === 'FCC-A')!.ports.map((x) => [x.name, x.bus])).toEqual([['RX1', 'A429-A'], ['CAN1', 'CAN-A']]);
    act(() => store.undo());
    expect(store.project).toBe(p);
  });

  it('are not given a port once they are not ticked any more', () => {
    toReceivers(portless());
    const box = () => readers().getByRole('checkbox', { name: /^FCC-C/ });
    click(box());
    press('Add both missing ports');
    click(box());
    apply();
    expect(store.project.deviceTypes!.find((t) => t.name === 'Display 1')!.ports).toEqual([]);
  });
});

describe('two new buses of one kind', () => {
  /** The new LRU sends on two CAN ports, and FCC-B has a CAN1 that its hardware does not know. */
  function twoCan(): Project {
    const p = portless();
    const d = designOfStored(kept(p));
    return saved(withDesign(p, {
      ...d, deviceTypes: d.deviceTypes!.map((t) => (t.id === ADAHRS ? { ...t, ports: [...t.ports, { ...t.ports.find((q) => q.id === 'CAN1')!, id: 'CAN2' }] } : t)),
      devices: d.devices.map((x) => (x.name === 'FCC-B' ? { ...x, ports: [{ id: 'P1', name: 'CAN1', bus: '' }] } : x)),
      interfaces: d.interfaces.map((x, i) => (i ? x : { ...x, revisions: x.revisions.map((r) => ({ ...r, outputs: r.outputs.map((o) => ({ ...o, ports: [...o.ports, 'CAN2'] })) })) })),
    }));
  }
  it('give two ports, each for its own bus, also when one is taken back', () => {
    const p = twoCan();
    const revision = designOfStored(kept(p)).interfaces[0].revisions[0].id;
    let x = newInstall(p, { revision, name: 'ADAHRS-L' });
    for (const id of ['CAN1', 'CAN2']) { const at = lookUp(p, x); x = withNewBus(at, x, x.lrus[0].id, at.type!.ports.find((t) => t.id === id)!); }
    const output = lookUp(p, x).own!.outputs[0].id;
    const fcc = p.devices.find((y) => y.id === 'FCC-A')!.uid!;
    x = withNewPorts(p, withReaders(x, x.lrus[0].id, output, [fcc]));
    const portsOf = (d: InstallDraft) => { const done = applyInstall(true, p, d, reviewInstall(p, d).evidence); return done.ok ? done.project.devices.find((y) => y.id === 'FCC-A')!.ports.map((y) => [y.name, y.bus]) : done; };
    // CAN1 is a name in use on the other LRU of the hardware, which can get the port too.
    expect(portsOf(x)).toEqual([['CAN2', 'CAN-A'], ['CAN3', 'CAN-B']]);
    const less = takeBack(p, x, stagedEdits(x).find((e) => e.kind === 'port')!);
    expect(portsOf(less)).toEqual([['CAN3', 'CAN-B']]);
    expect(missingPorts(lookUp(p, less), less).map((m) => m.bus.name)).toEqual(['CAN-A']);
  });
});

describe('what the wizard says and fills in', () => {
  it('reviews the receivers of each path, and names one that no path reaches', () => {
    toReceivers(portless());
    click(readers().getByRole('checkbox', { name: /^FCC-A/ }));
    click(readers().getByRole('checkbox', { name: /^FCC-C/ }));
    press('Add a CAN port for CAN-A to FCC-A');
    press('Continue to review');
    const rows = screen.getAllByRole('row').map((x) => x.textContent!).filter((x) => x.startsWith('ADAHRS-L'));
    expect(rows.find((x) => x.includes('A429-TX1'))).toMatch(/HzFCC-C \(left out\)$/);
    expect(rows.find((x) => x.includes('CAN1'))).toMatch(/HzFCC-A and FCC-C \(left out\)$/);
  });

  it('names the LRUs that have no input for it, instead of leaving them out without a word', () => {
    const p = portless(true);
    const d = designOfStored(kept(p));
    // FCC-D runs on a specification that needs nothing.
    const own = d.interfaces.find((x) => x.revisions[0].inputs.length)!;
    const bare = { id: 'ICD-IFC-0909', revisions: [{ ...own.revisions[0], id: 'ICD-IFC-0909-R1', name: 'Bare', inputs: [], outputs: [] }] };
    toReceivers(saved(withDesign(p, { ...d, interfaces: [...d.interfaces, bare], devices: d.devices.map((x) => (x.name === 'FCC-D' ? { ...x, interfaceRevision: 'ICD-IFC-0909-R1' } : x)) })));
    const line = screen.getByText(/^1 LRU without a free input that accepts AirData/);
    expect(line.closest('details')!.textContent).toContain('FCC-D');
  });

  it('chooses the only bus that fits a port, and calls the LRU what its hardware is', () => {
    const p = portless();
    const type = p.deviceTypes!.find((t) => t.id === ADAHRS)!;
    const revision = designOfStored(kept(p)).interfaces[0].revisions[0].id;
    const can: Bus = { ...sampleProject().buses.find((b) => b.protocol === 'CAN')!, id: 'ICD-BUS-0908' };
    const on = (...buses: Bus[]) => saved(withDesign(p, { ...designOfStored(kept(p)), buses }));
    const one = on(can);
    const lru = newInstall(one, { revision }).lrus[0];
    expect(lru.title).toBe(type.name);
    expect(lru.wires).toEqual({ CAN1: can.id });
    // With two, it is for a person to say.
    const two = on(can, { ...can, id: 'ICD-BUS-0909', name: 'CAN-Y', code: 'CAN-Y' });
    expect(newInstall(two, { revision }).lrus[0].wires).toEqual({});
    expect(newInstall(one, { revision, title: 'My own words' }).lrus[0].title).toBe('My own words');
  });
});
