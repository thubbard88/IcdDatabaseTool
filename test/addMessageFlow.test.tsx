import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { busGuide } from '../src/webview/lib/addBusSession';
import { lruGuide } from '../src/webview/lib/addLruSession';
import { ADD_MESSAGE, messageGuide } from '../src/webview/lib/addMessageSession';
import { currentDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { keptText, restoreDrafts } from '../src/webview/lib/guided';
import { navigate, parseHash } from '../src/webview/lib/router';
import { realizationsOf } from '../src/core/routing';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { hardware } from './addSignalFixture';

/* Issue #137 through the whole app: from Messages, a bus and Routing, with what is missing defined on the way. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: [Parameters<typeof navigate>[0], string?] = ['messages']) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
const tick = (name: string | RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const next = () => press('Continue');
const acceptErrors = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box) fireEvent.click(box); };
const endAll = () => { messageGuide.end(); busGuide.end(); lruGuide.end(); endDraft(); };
const frame = (n: number) => within(screen.getByRole('region', { name: `Frame ${n} on CAN-B` }));
const address = (n: number, v: string) => fireEvent.change(frame(n).getByLabelText(/ID/), { target: { value: v } });
/** Without a wire to FCC-B, on any bus. */
const cut = (): Project => { const p = hardware({ without: ['FCC-B'] }); return { ...p, devices: p.devices.map((x) => (x.id === 'FCC-B' ? { ...x, ports: x.ports.map((y) => ({ ...y, bus: '' })) } : x)) }; };

const content = (signals = [/Calibrated Airspeed/, /Mach/]) => {
  type('Message name', 'Probe_Health'); type('Subsystem', 'air');
  signals.forEach(tick);
};
const receive = (receivers: string[]) => receivers.forEach((r) => fireEvent.click(within(screen.getByRole('group', { name: 'LRUs that receive it' })).getByRole('checkbox', { name: new RegExp(`^${r}`) })));
const lrus = (receivers = ['FCC-A', 'FCC-B']) => { type('Sender', 'ADC-1'); receive(receivers); };
const fromBus = (p: Project) => { open(p, ['buses', 'CAN-B']); press('Add message on this bus'); };
const toFrames = () => { content(); next(); lrus(); next(); };
const toReview = () => { toFrames(); address(1, '0x190'); address(2, '0x191'); press('Continue to review'); };

beforeEach(() => { endAll(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endAll(); vi.restoreAllMocks(); });

describe('from start to end', () => {
  it('makes the message and its frames in one edit, opens the chosen frame, and Undo takes it all back', () => {
    const p = hardware();
    fromBus(p);
    expect(title()).toBe('Name the message and choose its signals');
    toReview();
    expect(title()).toBe('Review and apply');
    expect(screen.getByText('Mapping complete.')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Frames' })).getAllByText('Included')).toHaveLength(2);
    expect(now.project).toBe(p);
    acceptErrors();
    press('Apply to working copy');
    expect(title()).toBe('Probe_Health is in the working copy');
    expect(now.edits).toBe(1);
    press('Undo this message');
    expect(now.project).toBe(p);
    acceptErrors(); press('Apply to working copy');
    const m = now.project.messages.find((x) => x.name === 'Probe_Health')!;
    const [r] = realizationsOf(now.project, m.id);
    type('Frame to open', r.frames[1].id);
    press('Open the message at this frame');
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'messages', param: m.id, target: { realization: r.id, frame: r.frames[1].id } });
    expect(messageGuide.current()).toBeUndefined();
  });
  it('starts from Messages and from an LRU on Routing, and goes back there', () => {
    open(hardware(), ['messages', 'ICD-MSG-0143']);
    press('Add message');
    expect(title()).toBe('Name the message and choose its signals');
    press('Discard draft');
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'messages', param: 'ICD-MSG-0143' });
    act(() => navigate('routing', 'ICD-MSG-0142', { publisher: 'ADC-1' }));
    press('Add message from ADC-1');
    expect(messageGuide.current()!.draft.publisher).toBe('ADC-1');
    press('Discard draft');
    expect(parseHash(window.location.hash).screen).toBe('routing');
  });
  it('leaves the project as it is when it is given up, and asks first', () => {
    const p = hardware();
    fromBus(p);
    toReview();
    press('Discard draft');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard draft' }));
    expect(now.project).toBe(p);
    expect(now.edits).toBe(0);
    expect(parseHash(window.location.hash)).toMatchObject({ screen: 'buses', param: 'CAN-B' });
  });
  it('keeps what was entered on Back', () => {
    fromBus(hardware());
    toFrames();
    address(1, '0x190');
    press('Back'); press('Back');
    expect(value('Message name')).toBe('Probe_Health');
    next(); next();
    expect((frame(1).getByLabelText(/ID/) as HTMLInputElement).value).toBe('0x190');
  });
});

describe('the frames', () => {
  it('names what is wrong and takes the focus there, also for a signal that is not on show', async () => {
    fromBus(hardware());
    toFrames();
    address(1, '0x190'); address(2, '400');
    press('Continue to review');
    expect(title()).toBe('Lay out the frames');
    await waitFor(() => expect(document.activeElement).toBe(frame(2).getByLabelText(/ID/)));
    address(2, '0x191');
    const show = (name: string) => fireEvent.click(within(screen.getByRole('table', { name: 'Signals on CAN-B' })).getByRole('button', { name }));
    show('[Mach]');
    type('Width, bits', '3');
    show('[Calibrated Airspeed]');
    press('Continue to review');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Width, bits')));
    expect(screen.getByRole('group', { name: 'Field of [Mach]' })).toBeTruthy();
  });
  it('lets a signal have a frame of its own, or none, and says so', () => {
    fromBus(hardware());
    toFrames();
    type('Frame of [Calibrated Airspeed] on CAN-B', 'new');
    expect(frame(1).getByText(/carries nothing/)).toBeTruthy();
    press('Remove Frame 1 on CAN-B');
    type('Frame of [Mach] on CAN-B', '');
    expect(screen.getByText('Not carried here')).toBeTruthy();
    press('Remove Frame 1 on CAN-B');
    address(1, '0x190');
    press('Continue to review');
    expect(screen.getByText('Mapping incomplete.')).toBeTruthy();
    const arrives = within(screen.getByRole('table', { name: 'What arrives' }));
    expect(arrives.queryByText('Verified')).toBeNull();
    expect(arrives.getAllByText('Failed')).toHaveLength(2);
  });
});

describe('what is missing', () => {
  it('leaves a receiver without a route only when that is ticked, and does not call it verified', () => {
    fromBus(cut());
    content(); next(); lrus(); next();
    expect(title()).toBe('Choose the LRUs and the route');
    expect(within(screen.getByRole('region', { name: 'Route to FCC-B' })).getByText('Wiring missing')).toBeTruthy();
    tick(/^Leave FCC-B without a route/); next();
    expect(screen.getByText(/FCC-B has no route/)).toBeTruthy();
    address(1, '0x190'); address(2, '0x191');
    press('Continue to review');
    const row = within(screen.getByRole('table', { name: 'What arrives' })).getByRole('row', { name: /FCC-B/ });
    expect(row.textContent).toMatch(/No route0 of 2.*Failed/);
    // It is not made a receiver, and the review says so, so there is no error to accept (#311).
    expect(screen.getByText(/FCC-B cannot be a receiver of/)).toBeTruthy();
    press('Apply to working copy');
    // What is mapped is what has a receiver.
    expect(screen.getByText(/deliveries carried/).textContent).toBe('Mapping complete, 2 of 2 deliveries carried');
  });
  it('can wire the port inside the draft', () => {
    fromBus(cut());
    content(); next(); lrus();
    press('Choose a connection');
    expect(title()).toBe('Complete a definition');
    fireEvent.click(screen.getAllByRole('radio').find((x) => /CAN-B/.test(x.closest('label')!.textContent!)) ?? screen.getAllByRole('radio')[0]);
    fireEvent.submit(screen.getByRole('form', { name: 'Connect FCC-B' }));
    expect(screen.getByText('All compatible, nothing to set up')).toBeTruthy();
    expect(messageGuide.current()!.draft.staged).toHaveLength(1);
  });
  it('changes the type of an LRU of this draft without a review', () => {
    fromBus(hardware());
    content(); next(); lrus(['FCC-A']);
    type('Short name of the LRU', 'HMU-1'); press('Add as receiver');
    const define = () => fireEvent.click(within(screen.getByRole('region', { name: 'Route to HMU-1' })).getByRole('button', { name: /^(Quick add|Open the ports of) HMU-1/ }));
    const reviewed = () => screen.queryByRole('checkbox', { name: 'I have reviewed what this does to every LRU of this type' });
    define();
    type('What it is', 'Heater monitor'); type('LRU type', '+'); type('Type name', 'Heater monitor unit');
    press('Add port'); type('ID of port 1', 'CAN X'); type('Protocol of CAN X', 'CAN'); press('Stage and return');
    define();
    type('Direction of CAN X', 'Bidirectional'); type('Supported rates of CAN X', '500 kbit/s');
    expect(reviewed()).toBeNull();
    press('Stage and return');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('defines a signal in Add Signal, and makes one message', () => {
    const p = hardware();
    fromBus(p);
    content([/Mach/]);
    press('Define a new signal');
    expect(title()).toBe('Define the signal');
    expect(within(screen.getByRole('navigation', { name: 'Steps' })).getAllByRole('button').map((x) => x.textContent)).toEqual([expect.stringContaining('Logical signal'), expect.stringContaining('Review')]);
    expect(currentDraft()!.draft.alone).toBe(true);
    type('Name', 'Probe Heater On');
    press('Boolean');
    type('False means', 'Off'); type('True means', 'On');
    type(/required rate/i, '20');
    press('Continue to review');
    expect(title()).toBe('Review the definition');
    acceptErrors();
    press('Use it for the message');
    expect(title()).toBe('Name the message and choose its signals');
    expect(value('Message name')).toBe('Probe_Health');
    const { draft } = messageGuide.current()!;
    expect(draft.signals).toHaveLength(2);
    expect(now.project).toBe(p);
    next(); lrus(); next();
    messageGuide.current()!.draft.plans['CAN-B'].frames.forEach((_, i) => address(i + 1, `0x19${i}`));
    press('Continue to review'); acceptErrors(); press('Apply to working copy');
    expect(now.edits).toBe(1);
    expect(now.project.messages).toHaveLength(p.messages.length + 1);
    expect(now.project.signals.at(-1)).toMatchObject({ id: draft.signals[1], name: expect.stringContaining('Probe Heater On') });
  });
  it('goes on without the signal when that is given up', () => {
    fromBus(hardware());
    content([/Mach/]);
    press('Define a new signal');
    press('Discard draft');
    expect(title()).toBe('Name the message and choose its signals');
    expect(messageGuide.current()!.draft.signals).toHaveLength(1);
  });
  it.each([
    { as: 'receiver', name: 'HMU-1' }, { as: 'receiver', name: 'HMU-2' }, { as: 'publisher', name: 'HMU-1' }, { as: 'publisher', name: 'HMU-2' },
  ])('defines an LRU that is not there in Add LRU, and takes it back as the $as under the name $name', ({ as, name }) => {
    const p = hardware();
    fromBus(p);
    content(); next();
    if (as === 'receiver') lrus(['FCC-A']); else lrus([]);
    type('Short name of the LRU', 'HMU-1'); press(`Add as ${as === 'publisher' ? 'sender' : as}`);
    // Offered beside the list, and again at each route that needs it.
    fireEvent.click(screen.getAllByRole('button', { name: 'Add HMU-1' })[0]);
    expect(title()).toBe('Name the LRU and its hardware');
    expect(value('Name')).toBe('HMU-1');
    type('Name', name); type('What it is', 'Heater monitor'); type('Hardware it is', '+'); type('Type name', 'Heater monitor unit'); next();
    press('Add port'); type('Port ID', 'CAN X'); type('Protocol', 'CAN'); type('Variants', 'CAN 2.0B'); type('Direction', 'Bidirectional'); type('Supported rates, bit/s', '500 kbit/s'); next();
    type('Reads its inputs at, Hz', '50'); type('Wire CAN X to', 'CAN-B'); press('Continue to review');
    acceptErrors();
    press('Use it for the message');
    expect(title()).toBe('Choose the LRUs and the route');
    expect([now.project === p, now.edits, lruGuide.current()]).toEqual([true, 0, undefined]);
    if (as === 'publisher') receive(['FCC-A']);
    const roles = as === 'receiver' ? { publisher: 'ADC-1', receivers: ['FCC-A', name] } : { publisher: name, receivers: ['FCC-A'] };
    expect(messageGuide.current()!.draft).toMatchObject(roles);
    next();
    address(1, '0x190'); address(2, '0x191'); press('Continue to review');
    expect(screen.getByText('Mapping complete.')).toBeTruthy();
    acceptErrors();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    expect(now.project.devices.filter((d) => d.id.startsWith('HMU'))).toMatchObject([{ id: name, ports: [{ name: 'CAN X', bus: 'CAN-B' }] }]);
    const id = now.project.messages.find((m) => m.name === 'Probe_Health')!.id;
    expect(now.project.roles[id]).toEqual({ [roles.publisher]: 'P', ...Object.fromEntries(roles.receivers.map((r) => [r, 'S'])) });
    press('Undo this message');
    expect(now.project).toBe(p);
  });
  it('offers Add bus where no bus fits, with the ports it needs, and takes the bus back', () => {
    const p = hardware({ without: ['ADC-1', 'FCC-A', 'FCC-B'] });
    const bare: Project = { ...p, buses: p.buses.filter((b) => b.protocol !== 'CAN'), realizations: p.realizations.filter((r) => !r.bus.startsWith('CAN')), devices: p.devices.map((d) => ({ ...d, ports: d.ports.map((x) => ({ ...x, bus: '' })) })) };
    open(bare);
    press('Add message');
    content(); next(); lrus(['FCC-A']);
    press('Add a bus');
    expect(title()).toBe('Choose the protocol and its settings');
    type('Name', 'CAN-H'); next(); next(); press('Continue to review');
    acceptErrors();
    press('Use it for the message');
    expect(title()).toBe('Choose the LRUs and the route');
    expect((within(screen.getByRole('region', { name: 'Route to FCC-A' })).getByRole('checkbox', { name: /^CAN-H/ }) as HTMLInputElement).checked).toBe(true);
    next();
    expect(screen.getByRole('region', { name: 'Frames on CAN-H' })).toBeTruthy();
    expect(now.project).toBe(bare);
  });
});

describe('the draft', () => {
  it('is not applied to a project that changed during the review, until it is checked again', () => {
    fromBus(hardware());
    toReview(); acceptErrors();
    act(() => now.update((p) => ({ ...p, signals: p.signals.map((s) => (s.name === '[Mach]' ? { ...s, max: 40 } : s)) })));
    const changed = now.project;
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    press('Check against the project now');
    expect(screen.getByRole('alert').textContent).toMatch(/\[Mach\].*The encoding does not work/);
    expect(now.project).toBe(changed);
  });
  it('is kept while the workbench is closed, with the signal being defined for it', () => {
    const p = hardware();
    fromBus(p);
    content([/Mach/]);
    press('Define a new signal');
    type('Name', 'Probe Heater On');
    const kept = keptText(p)!;
    cleanup(); endAll();
    expect(restoreDrafts(kept, p, { opening: {} })).toEqual([]);
    expect(messageGuide.current()!.draft.name).toBe('Probe_Health');
    expect(currentDraft()!.caller).toEqual({ key: 'add-message', ask: 'signal' });
    expect(currentDraft()!.draft.alone).toBe(true);
  });
  it('is opened by its address', () => {
    open(hardware(), ['messages', ADD_MESSAGE]);
    expect(title()).toBe('Name the message and choose its signals');
  });
});
