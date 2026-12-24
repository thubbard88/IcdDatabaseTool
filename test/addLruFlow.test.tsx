import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { Shell } from '../src/webview/App';
import { ADD_LRU, lruGuide } from '../src/webview/lib/addLruSession';
import { currentDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { saveType } from '../src/webview/lib/interfaces';
import { navigate, parseHash } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { FCC, hardware } from './addSignalFixture';

/* Issue #135 through the whole app: from Add LRU to one undoable edit, and from a signal that needs an LRU and back. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: [Parameters<typeof navigate>[0], string?] = ['devices']) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const next = () => press('Continue');
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };

const describeIt = () => { type('What it is', 'Heater monitor'); type('Subsystem, optional', 'air'); type('Hardware it is', '+'); type('Type name', 'Heater monitor unit'); type('Part number, if known', 'HM-10'); };
const listPorts = () => { press('Add port'); type('Port ID', 'CAN X'); type('Variants', 'CAN 2.0B'); type('Direction', 'Receive'); type('Supported rates', '500 kbit/s'); };
const toReview = () => {
  press('Add LRU');
  type('Name', 'HMU-1'); describeIt(); next();
  listPorts(); next();
  type('Reads its inputs at, Hz', '50'); type('Wire CAN X to', 'CAN-B');
  press('Continue to review');
};

beforeEach(() => { endDraft(); lruGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endDraft(); lruGuide.end(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('from Devices', () => {
  it('makes a receive-only LRU of a new type in one edit, and Undo takes all of it back', () => {
    const p = hardware();
    open(p);
    toReview();
    expect(title()).toBe('Review and apply');
    const row = within(screen.getByRole('table', { name: 'Port inventory' })).getByRole('rowheader', { name: 'CAN X' }).closest('tr')!;
    expect([...row.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['CAN, CAN 2.0B', 'Receive', '500 kbit/s', 'Not set', 'No limit given', 'CAN-B']);
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    expect(title()).toBe('HMU-1 is in the working copy');
    expect([now.edits, now.dirty]).toEqual([1, true]);
    expect(now.project.devices.slice(0, -1)).toEqual(p.devices);
    press('Undo this LRU');
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    press('Open HMU-1');
    expect(title()).toBe('HMU-1');
    expect(lruGuide.current()).toBeUndefined();
  });
  it('installs a type that exists with every port free, and says who else is one', () => {
    const p = hardware();
    open(p);
    press('Add LRU');
    type('Name', 'FCC-C'); type('What it is', 'Third computer'); type('Hardware it is', FCC.id); next();
    expect(screen.getByRole('table', { name: 'Ports' })).toBeTruthy();
    expect(screen.getByText('FCC-A, FCC-B')).toBeTruthy();
    next();
    expect(screen.getByText('Not known')).toBeTruthy();
    press('Continue to review');
    expect(screen.getByText(/FCC-A, FCC-B are the same type\. Their ports, wiring and sampling stay as they are/)).toBeTruthy();
    expect(screen.getByText('None. Every port is free.')).toBeTruthy();
    acceptErrors();
    press('Apply to working copy');
    expect(now.project.deviceTypes).toEqual(p.deviceTypes);
    expect(now.project.devices.at(-1)).toMatchObject({ id: 'FCC-C', typeId: FCC.id, ports: [] });
  });
  it('refuses two ports of one name, and takes the focus there', async () => {
    open(hardware());
    press('Add LRU');
    type('Name', 'HMU-1'); describeIt(); next(); listPorts();
    press('Add another port like CAN X');
    fireEvent.change(screen.getAllByLabelText('Port ID')[1], { target: { value: 'CAN X' } });
    next();
    expect(title()).toBe('List the physical ports');
    expect(screen.getByText('One thing to mend')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByLabelText('Port ID')[1]));
  });
  it('keeps what was typed on Back', () => {
    open(hardware());
    toReview();
    press('Back'); press('Back'); press('Back');
    expect([value('Name'), value('Part number, if known')]).toEqual(['HMU-1', 'HM-10']);
  });
  it('leaves the project as it was when it is cancelled at the review', () => {
    const p = hardware();
    open(p);
    toReview();
    press('Cancel draft');
    press('Discard the draft');
    expect([now.project === p, now.edits, lruGuide.current()]).toEqual([true, 0, undefined]);
    expect(title()).toBe('Device catalogue');
  });
  it('is not applied to a project that changed during the review until it was checked again', () => {
    open(hardware());
    toReview();
    act(() => now.update((p) => ({ ...p, devices: [...p.devices, { ...p.devices[0], id: 'hmu-1', uid: 'ICD-DEV-0900', ports: [] }] })));
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    press('Check against the project now');
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    press('Go to step 1');
    type('Name', 'HMU-2'); next(); next(); press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    expect(now.project.devices.at(-1)!.id).toBe('HMU-2');
    expect(now.edits).toBe(2);
  });
  it('opens by its address, and leads to the editor of a shared type with the draft kept', () => {
    open(hardware(), ['devices', ADD_LRU]);
    expect(title()).toBe('Name the LRU and its hardware');
    type('Name', 'FCC-C'); type('What it is', 'Third computer'); type('Hardware it is', FCC.id); next();
    press('Change the type itself');
    expect(parseHash(window.location.hash)).toEqual({ screen: 'devices', target: { type: FCC.id } });
    expect(screen.getByRole('form', { name: `Edit ${FCC.name}` })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'LRU draft' }).textContent).toMatch(/Adding an LRU: FCC-C/);
    act(() => now.update((p) => saveType(p, { ...FCC, ports: [...FCC.ports, { id: 'CAN3', protocol: 'CAN' }] })));
    press('Back to the draft');
    press('Check against the project now');
    expect(within(screen.getByRole('table', { name: 'Ports' })).getByRole('rowheader', { name: 'CAN3' })).toBeTruthy();
  });
  it('still has the quick way', () => {
    open(hardware());
    press('New device');
    expect(screen.getByRole('button', { name: 'Create device' })).toBeTruthy();
  });
});

describe('from a signal that names an LRU nobody has defined', () => {
  const nameIt = () => {
    press('New signal');
    type('Name', 'Probe Heater Current'); type('Unit, optional', 'A'); type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1'); type('Minimum update rate, Hz', '20');
    next();
    press('Create a message');
    type('Message name', 'Probe_Health'); type('Subsystem', 'air'); type('Publisher', 'ADC-1');
    type('Short name of the LRU', 'HMU-1'); press('Add as receiver');
  };
  it('goes there and comes back with it, and nothing changes until the signal is applied', () => {
    const p = hardware();
    open(p, ['signals']);
    nameIt();
    press('Define HMU-1 step by step');
    expect(title()).toBe('Name the LRU and its hardware');
    expect(value('Name')).toBe('HMU-1');
    // It may well get another name.
    type('Name', 'HMU-2'); describeIt(); type('Subsystem, optional', '+'); type('Name of the new subsystem', 'Ice protection'); next(); listPorts(); next();
    type('Reads its inputs at, Hz', '50'); type('Wire CAN X to', 'CAN-B'); press('Continue to review');
    acceptErrors();
    press('Use it for the signal');
    expect(title()).toBe('Choose the message');
    expect(value('Message name')).toBe('Probe_Health');
    expect([now.project === p, now.edits, lruGuide.current()]).toEqual([true, 0, undefined]);
    expect(currentDraft()!.draft.message.receivers).toEqual(['HMU-2']);
    // The subsystem that came with it can be chosen, and not made a second time.
    type('Subsystem', '+'); type('Name of the new subsystem', 'Ice protection'); next();
    expect(screen.getAllByText('A subsystem with this name exists. Choose it from the list.').length).toBeGreaterThan(0);
    type('Subsystem', 'ice-protection'); next();
    expect(within(screen.getByRole('region', { name: 'Route to HMU-2' })).getByText('Compatible')).toBeTruthy();
    next();
    type(/^Frame ID/, '0x190');
    press('Continue to review');
    acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    expect(now.project.devices.at(-1)).toMatchObject({ id: 'HMU-2', subsystemId: 'ice-protection', ports: [{ name: 'CAN X', bus: 'CAN-B' }] });
    expect(now.project.subsystems.filter((s) => s.name === 'Ice protection')).toHaveLength(1);
    act(() => now.undo());
    expect(now.project).toBe(p);
  });
  it('gives the LRU up and keeps the signal', () => {
    const p = hardware();
    open(p, ['signals']);
    nameIt();
    press('Define HMU-1 step by step');
    act(() => navigate('signals', 'add-signal'));
    expect(screen.getByText('This draft waits for the LRU')).toBeTruthy();
    press('Go to the LRU');
    describeIt();
    press('Cancel draft');
    press('Discard the draft');
    expect(title()).toBe('Choose the message');
    expect(currentDraft()!.draft.message).toMatchObject({ name: 'Probe_Health', receivers: ['HMU-1'] });
    expect(currentDraft()!.draft.staged).toEqual([]);
    expect(now.project).toBe(p);
  });
});

describe('closing the workbench', () => {
  let posted: ToHost[];
  let screens: typeof import('../src/webview/lib/router');
  const send = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
  const start = async (p: Project) => {
    cleanup();
    posted = [];
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
    vi.resetModules();
    const { Shell: S } = await import('../src/webview/App');
    const store = await import('../src/webview/model/store');
    screens = await import('../src/webview/lib/router');
    const Watch = () => { now = store.useProject(); return null; };
    act(() => screens.navigate('signals'));
    render(<store.ProjectProvider><Watch /><S /></store.ProjectProvider>);
    send({ type: 'project', reason: 'load', session: 1, folder: '/a', revision: 'r1', project: p, user: 'T' });
  };
  it('keeps both the signal and the LRU it waits for', async () => {
    await start(hardware());
    press('New signal');
    type('Name', 'Probe Heater Current'); type('Unit, optional', 'A'); type(/^Lowest value/, '0'); type(/^Highest value/, '25'); type(/^Resolution/, '0.1'); type('Minimum update rate, Hz', '20');
    next();
    press('Create a message');
    type('Short name of the LRU', 'HMU-1'); press('Add as receiver');
    press('Define HMU-1 step by step');
    describeIt();
    const last = posted.filter((m) => m.type === 'signalDraft').at(-1)!;
    const text = last.type === 'signalDraft' ? last.text! : '';
    await start(hardware());
    send({ type: 'signalDraft', session: 1, text });
    expect(screen.getAllByRole('region', { name: /draft$/ })).toHaveLength(1);
    press('Back to the draft');
    expect([value('Name'), value('Type name')]).toEqual(['HMU-1', 'Heater monitor unit']);
    act(() => screens.navigate('signals', 'add-signal'));
    expect(screen.getByText('This draft waits for the LRU')).toBeTruthy();
    press('Give the LRU up');
    expect(title()).toBe('Choose the message');
  });
});
