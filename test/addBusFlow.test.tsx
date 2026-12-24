import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { ADD_BUS, busGuide } from '../src/webview/lib/addBusSession';
import { lruGuide } from '../src/webview/lib/addLruSession';
import { currentDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { addBus } from '../src/webview/lib/busEdit';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { navigate, parseHash } from '../src/webview/lib/router';
import { devicesOn } from '../src/webview/lib/routing';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { ADC, FCC, hardware } from './addSignalFixture';

/* Issue #136 through the whole app: from Buses, from Topology, and for a signal or an LRU that needs a bus. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: [Parameters<typeof navigate>[0], string?] = ['buses']) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const next = () => press('Continue');
const port = (device: string, name: string | RegExp) => within(screen.getByRole('group', { name: device })).getByRole('checkbox', { name }) as HTMLInputElement;
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const free = () => hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] });
/** Without a CAN bus, or anything on one. */
const noCan = (): Project => {
  const q = hardware({ adc: { ...ADC, ports: [ADC.ports[1]] }, fcc: { ...FCC, ports: [FCC.ports[1]] } });
  return { ...q, buses: q.buses.filter((b) => b.protocol !== 'CAN'), devices: q.devices.map((d) => ({ ...d, ports: d.ports.map((x) => ({ ...x, bus: '' })) })), realizations: q.realizations.filter((r) => !r.bus.startsWith('CAN')) };
};
const endAll = () => { busGuide.end(); lruGuide.end(); endDraft(); };

const toReview = () => {
  press('Add bus and connect');
  type('Name', 'CAN-H'); next();
  fireEvent.click(port('ADC-1', /^CAN2/)); fireEvent.click(port('FCC-A', /^CAN2/)); next();
  press('Continue to review');
};

beforeEach(() => { endAll(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endAll(); vi.restoreAllMocks(); });

describe('from Buses', () => {
  it('makes the bus and its connections in one edit, which Undo takes back', () => {
    const p = free();
    open(p);
    toReview();
    expect(title()).toBe('Review and apply');
    const rows = within(screen.getByRole('table', { name: 'Connections' })).getAllByRole('rowheader').map((x) => x.textContent);
    expect(rows).toEqual(['ADC-1', 'FCC-A']);
    expect(screen.getByText(/whether its capacity is enough is not known/)).toBeTruthy();
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    expect(title()).toBe('CAN-H is in the working copy');
    expect(now.edits).toBe(1);
    expect(devicesOn(now.project, 'CAN-H').map((d) => d.id)).toEqual(['ADC-1', 'FCC-A']);
    press('Undo this bus');
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    press('Open CAN-H');
    // No green figure on a bus that carries nothing.
    expect(screen.getByRole('heading', { name: 'CAN-H · settings' })).toBeTruthy();
    expect(screen.getAllByText('0%').filter((x) => x.classList.contains('ok'))).toEqual([]);
  });
  it('refuses a setting that cannot be read, and takes the focus there', async () => {
    open(free());
    press('Add bus and connect');
    type('Bit rate', 'fast'); next();
    expect(title()).toBe('Choose the protocol and its settings');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Bit rate')));
  });
  it('shows only the settings of the protocol, and keeps what was typed on Back', () => {
    open(free());
    press('Add bus and connect');
    expect(screen.queryByLabelText('Stop bits')).toBeNull();
    type('Protocol', 'RS-422'); type('Stop bits', '2'); next();
    press('Back');
    expect([value('Protocol'), value('Stop bits')]).toEqual(['RS-422', '2']);
    expect(screen.queryByLabelText('Variant')).toBeNull();
  });
  it('leaves the project as it was when it is cancelled at the review', () => {
    const p = free();
    open(p);
    toReview();
    press('Cancel draft'); press('Discard the draft');
    expect([now.project === p, now.edits, busGuide.current()]).toEqual([true, 0, undefined]);
    expect(title()).toBe('Physical layer · buses and links');
  });
  it('is not applied to a project that changed during the review until it was checked again', () => {
    open(free());
    toReview();
    act(() => now.update((p) => addBus(p, 'CAN-H', 'CAN')));
    const button = () => screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    press('Check against the project now');
    expect(button().disabled).toBe(true);
    press('Go to step 1');
    type('Name', 'CAN-J'); next(); next(); press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    expect(now.project.buses.slice(-2).map((b) => b.name)).toEqual(['CAN-H', 'CAN-J']);
    expect(new Set(now.project.buses.map((b) => b.id)).size).toBe(now.project.buses.length);
  });
  it('defines the ports of a device inside the draft', () => {
    const p = free();
    open(p, ['buses', ADD_BUS]);
    next();
    press('Define ports of DCU');
    expect(title()).toBe('Define the ports of DCU');
    press('Back without staging');
    expect(title()).toBe('Connect the ports');
    expect(now.project).toBe(p);
  });
  it('still has the quick way', () => {
    open(free());
    press('Add bus or link');
    expect(screen.getByRole('button', { name: 'Create bus' })).toBeTruthy();
  });
});

describe('from Topology', () => {
  it('goes back there, and draws the bus', () => {
    open(free(), ['topology']);
    toReview(); acceptErrors();
    press('Apply to working copy');
    press('Close');
    expect(parseHash(window.location.hash)).toEqual({ screen: 'topology' });
    expect(screen.getByTestId('topology-text').textContent).toMatch(/CAN-H: .*Shared by ADC-1 and FCC-A/);
  });
});

describe('with an LRU that is missing', () => {
  const start = () => { press('Add bus and connect'); type('Name', 'CAN-H'); next(); fireEvent.click(port('ADC-1', /^CAN2/)); press('Add an LRU for this bus'); };
  const define = () => { type('Name', 'FCC-C'); type('What it is', 'Third computer'); type('Hardware it is', FCC.id); next(); next(); };
  it('defines it, wires it to the new bus and applies both together', () => {
    const p = free();
    open(p);
    start();
    expect(title()).toBe('Name the LRU and its hardware');
    define();
    // The LRU is for a bus, so it does not start another one.
    expect(screen.queryByRole('button', { name: /^Add a bus for/ })).toBeNull();
    type('Wire CAN1 to', 'CAN-H'); press('Continue to review'); acceptErrors();
    press('Use it for the bus');
    expect(title()).toBe('Connect the ports');
    expect([port('ADC-1', /^CAN2/).checked, port('FCC-C', /^CAN1/).checked]).toEqual([true, true]);
    expect(now.project).toBe(p);
    next(); press('Continue to review'); acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    expect(devicesOn(now.project, 'CAN-H').map((d) => d.id)).toEqual(['ADC-1', 'FCC-C']);
    act(() => now.undo());
    expect(now.project).toBe(p);
  });
  it('keeps the bus draft when that is cancelled', () => {
    const p = free();
    open(p);
    start(); define();
    press('Cancel draft'); press('Discard the draft');
    expect(title()).toBe('Connect the ports');
    expect(busGuide.current()!.draft).toMatchObject({ name: 'CAN-H', staged: [], wires: [{ device: 'ADC-1', port: 'CAN2' }] });
    expect(now.project).toBe(p);
  });
});

describe('for an LRU being added', () => {
  it('comes back with the bus, wired', () => {
    const p = noCan();
    open(p, ['devices']);
    press('Add LRU');
    type('Name', 'FCC-C'); type('What it is', 'Third computer'); type('Hardware it is', FCC.id); next(); next();
    press('Add a bus for CAN2');
    expect(value('Protocol')).toBe('CAN');
    type('Name', 'CAN-H'); next();
    expect(port('FCC-C', /^CAN2/).checked).toBe(true);
    expect(screen.queryByRole('button', { name: 'Add an LRU for this bus' })).toBeNull();
    fireEvent.click(port('ADC-1', /^CAN2/)); next(); press('Continue to review'); acceptErrors();
    press('Use it for the LRU');
    expect(title()).toBe('Set sampling and wiring');
    expect(value('Wire CAN2 to')).toBe('CAN-H');
    press('Continue to review'); acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    expect(devicesOn(now.project, 'CAN-H').map((d) => d.id).sort()).toEqual(['ADC-1', 'FCC-C']);
  });
});

describe('for a signal', () => {
  const toRoute = () => {
    press('New signal');
    type('Name', 'Probe Heater Current'); type('Unit, optional', 'A'); type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1'); type('Minimum update rate, Hz', '20');
    next();
    press('Create a message');
    type('Message name', 'Probe_Health'); type('Subsystem', 'air'); type('Publisher', 'ADC-1');
    fireEvent.click(screen.getByRole('checkbox', { name: /^FCC-A/ }));
    next();
  };
  const route = () => within(screen.getByRole('region', { name: 'Route to FCC-A' }));
  it('proposes the ports at both ends, and the route is there on return', () => {
    const p = noCan();
    open(p, ['signals']);
    toRoute();
    expect(route().getByText('Definition missing')).toBeTruthy();
    fireEvent.click(route().getByRole('button', { name: 'Add a bus step by step' }));
    next();
    expect([port('ADC-1', /^CAN2/).checked, port('FCC-A', /^CAN2/).checked]).toEqual([true, true]);
    next(); press('Continue to review'); acceptErrors();
    press('Use it for the signal');
    expect(title()).toBe('Check the physical route');
    expect(route().getByText('Compatible')).toBeTruthy();
    // The receiver the bus was for keeps its name.
    expect(currentDraft()!.draft.message.receivers).toEqual(['FCC-A']);
    expect(now.project).toBe(p);
  });
  it('gives up everything that was being made when the first of a chain is given up', () => {
    open(noCan(), ['signals']);
    toRoute();
    fireEvent.click(route().getByRole('button', { name: 'Add a bus step by step' }));
    type('Name', 'CAN-H'); next();
    press('Add an LRU for this bus');
    type('Name', 'FCC-C');
    // All three are kept, and opened again in order.
    const text = keptText(now.project)!;
    expect(Object.keys(JSON.parse(text).drafts).sort()).toEqual(['add-bus', 'add-lru', 'add-signal']);
    act(() => { endAll(); });
    let failed: string[] = [];
    act(() => { failed = restoreDrafts(text, now.project, { opening: now.opening, folder: now.source.folder }); });
    expect(failed).toEqual([]);
    expect(lruGuide.current()!.base.buses.map((b) => b.name)).toContain('CAN-H');
    act(() => navigate('signals', 'add-signal'));
    press('Give the bus up');
    expect([busGuide.current(), lruGuide.current()]).toEqual([undefined, undefined]);
    expect(title()).toBe('Check the physical route');
  });
});
