import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { named } from '../src/core/stored/names';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { Shell } from '../src/webview/App';
import { currentDraft, endDraft } from '../src/webview/lib/addSignalSession';
import { navigate, parseHash } from '../src/webview/lib/router';
import { setDeviceSampling } from '../src/core/sampling';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { ADC, FCC, hardware } from './addSignalFixture';
import { fromFiles, toFiles } from './present';

/* Issue #27 through the whole app: from Add signal to one undoable edit, with the hardware there and with it missing. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, at: [Parameters<typeof navigate>[0], string?] = ['signals']) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const tick = (label: string | RegExp) => fireEvent.click(screen.getByRole('checkbox', { name: label }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const route = (to: string) => within(screen.getByRole('region', { name: `Route to ${to}` }));
const badge = (to: string) => route(to).getByText(/^(Compatible|Definition missing|Wiring missing|Incompatible)$/).textContent;
const next = () => press('Continue');

const defineSignal = () => {
  press('Add signal');
  type('Name', 'Probe Heater Current'); press('Float');
  type('Unit, optional', 'A');
  type(/^Lowest value/, '0');
  type(/^Highest value/, '25');
  type(/^Resolution/, '0.1');
  type('Bandwidth, Hz, optional', '2');
  type('Fastest change, A/s, optional', '50');
  type('Required rate, Hz', '20');
  type('Specified delay, ms, optional', '80');
  type('End-to-end limit, ms, optional', '100');
  type('Stale after, ms, optional', '150');
  type('Value on loss, optional', 'Mark invalid');
};
const defineMessage = () => {
  press('Create a message');
  type('Message name', 'Probe_Health');
  type('Subsystem', 'air');
  type('Sender', 'ADC-1');
  tick(/^FCC-A/);
  tick(/^FCC-B/);
};
const onlyCanB = () => {
  for (const to of ['FCC-A', 'FCC-B']) {
    const a = route(to).queryByRole('checkbox', { name: /^CAN-A/ }) as HTMLInputElement | null;
    if (a?.checked) fireEvent.click(a);
    const b = route(to).getByRole('checkbox', { name: /^CAN-B/ }) as HTMLInputElement;
    if (!b.checked) fireEvent.click(b);
  }
};
const assign = () => {
  type(/^Frame ID/, '0x190');
  press('Set 255 as invalid and 251 to 254 as reserved');
};
const toReview = () => { defineSignal(); next(); defineMessage(); next(); onlyCanB(); next(); assign(); press('Continue to review'); };

/** CAN2 is all the hardware has, and FCC-B's is not wired. */
const unwired = (): Project => {
  const p = hardware({ adc: { ...ADC, ports: [ADC.ports[1]] }, fcc: { ...FCC, ports: [FCC.ports[1]] }, without: ['FCC-B'] });
  return { ...p, devices: p.devices.map((d) => ({ ...d, ports: d.ports.filter((x) => x.name === 'CAN2' && d.id !== 'DCU') })) };
};

beforeEach(() => { endDraft(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); endDraft(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('hardware that exists', () => {
  it('goes from Add signal to one edit without any setup, and Undo takes all of it back', () => {
    const p = hardware();
    open(p);
    defineSignal();
    expect(screen.getByText('251')).toBeTruthy();
    next();
    defineMessage();
    next();
    expect(title()).toBe('Check the physical route');
    expect([badge('FCC-A'), badge('FCC-B')]).toEqual(['Compatible', 'Compatible']);
    onlyCanB();
    next();
    expect(title()).toBe('Assign it to a frame');
    assign();
    type('Decode a raw count', '123');
    expect(screen.getByText('123 is 12.3 A')).toBeTruthy();
    press('Continue to review');

    const row = (id: string) => [...within(screen.getByRole('table', { name: 'Delay at each receiver' })).getByRole('rowheader', { name: id }).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent);
    expect(row('FCC-A')).toEqual(['CAN-B', '100 Hz', '90.13 ms', '100 ms', '+9.87 ms', 'Bounded']);
    expect(row('FCC-B')).toEqual(row('FCC-A'));
    expect(screen.getByText('0.00% to 0.26%, limit 50%')).toBeTruthy();
    expect([now.edits, now.dirty, now.project === p]).toEqual([0, false, true]);

    press('Apply to working copy');
    expect(title()).toBe('[Probe Heater Current] is in the working copy');
    expect([now.edits, now.dirty]).toEqual([1, true]);
    expect(now.project.devices).toBe(p.devices);
    expect(now.project.buses).toBe(p.buses);
    expect(now.project.deviceTypes).toBe(p.deviceTypes);
    expect(screen.getByText('Pending in ADC-1, FCC-A and FCC-B')).toBeTruthy();
    expect(named(fromFiles(toFiles(now.project)))).toEqual(now.project);

    press('Undo this signal');
    expect(now.project).toBe(p);
    expect(title()).toBe('Review and apply');
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    press('Open signal');
    expect(title()).toBe('[Probe Heater Current]');
  });
});

describe('a draft that was applied', () => {
  it('is finished, also when its page is left by the menu and not by Close (#297)', () => {
    open(hardware());
    toReview();
    press('Apply to working copy');
    act(() => navigate('buses'));
    expect(currentDraft()).toBeUndefined();
    // Gone from the project again, as it is in every other project.
    act(() => now.discard());
    expect(screen.queryByRole('region', { name: 'Signal draft' })).toBeNull();
  });
});

describe('hardware that is missing', () => {
  it('wires FCC-B, keeps the draft and FCC-A, and joins the main path again', () => {
    const p = unwired();
    open(p);
    defineSignal(); next(); defineMessage(); next();
    expect([badge('FCC-A'), badge('FCC-B')]).toEqual(['Compatible', 'Wiring missing']);
    next();
    expect(title()).toBe('Check the physical route');
    expect(screen.getByText('One thing to mend')).toBeTruthy();
    // One main button: what mends a route is beside it, not instead of it (#297).
    expect([...document.querySelectorAll('main .btn.primary')].map((b) => b.textContent)).toEqual(['Continue']);

    fireEvent.click(route('FCC-B').getByRole('button', { name: 'Choose a connection' }));
    press('Back without staging');
    expect(badge('FCC-B')).toBe('Wiring missing');
    fireEvent.click(route('FCC-B').getByRole('button', { name: 'Choose a connection' }));
    expect(screen.getByText(/FCC-A is the same type and keeps its own wiring/)).toBeTruthy();
    press('Stage and return');
    expect([badge('FCC-A'), badge('FCC-B')]).toEqual(['Compatible', 'Compatible']);
    expect(now.project).toBe(p);
    next(); assign(); press('Continue to review');
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    const wired = (id: string) => now.project.devices.find((d) => d.id === id)!;
    expect(wired('FCC-B').ports.map((x) => [x.name, x.bus])).toEqual([['CAN2', 'CAN-B']]);
    expect(wired('FCC-A')).toBe(p.devices.find((d) => d.id === 'FCC-A'));
    expect(now.project.signals.find((s) => s.name === '[Probe Heater Current]')).toMatchObject({ bandwidthHz: 2, maxRate: 50, staleAfter: '150 ms', valueOnLoss: 'Mark invalid' });
  });

  it('installs an LRU that does not exist, with a new type, then wires it; taking it back leaves nothing', () => {
    const p = unwired();
    open(p);
    defineSignal(); next(); defineMessage();
    tick(/^FCC-B/);
    type('Short name of the LRU', 'HMU-1');
    press('Add as receiver');
    next();
    expect(badge('HMU-1')).toBe('Definition missing');
    fireEvent.click(route('HMU-1').getByRole('button', { name: 'Quick add HMU-1: only what this route needs' }));
    type('What it is', 'Heater monitor');
    type('LRU type', '+');
    type('Type name', 'Heater monitor unit');
    press('Add port');
    type('ID of port 1', 'CAN X'); type('Protocol of CAN X', 'CAN');
    press('Stage and return');
    // The port says nothing about what it can do, so the route is still not known.
    expect(badge('HMU-1')).toBe('Definition missing');
    fireEvent.click(route('HMU-1').getByRole('button', { name: 'Open the ports of HMU-1' }));
    type('Variant of CAN X', 'CAN 2.0B');
    type('Direction of CAN X', 'Bidirectional');
    type('Supported rates of CAN X', '500 kbit/s');
    type('Reads its inputs at, Hz', '50');
    press('Stage and return');
    // The type is only in this draft, so there is nothing of anybody else to review.
    expect(badge('HMU-1')).toBe('Wiring missing');
    fireEvent.click(route('HMU-1').getByRole('button', { name: 'Choose a connection' }));
    press('Stage and return');
    expect(badge('HMU-1')).toBe('Compatible');
    press('Take back: Install HMU-1 as Heater monitor unit');
    expect(currentDraft()!.draft.staged).toEqual([]);
    expect(badge('HMU-1')).toBe('Definition missing');
    expect(now.project).toBe(p);
  });

  it('defines a bus and proposes its connections', () => {
    const q = unwired();
    const p = { ...q, buses: q.buses.filter((b) => b.protocol !== 'CAN'), devices: q.devices.map((d) => ({ ...d, ports: d.ports.map((x) => ({ ...x, bus: '' })) })), realizations: q.realizations.filter((r) => !r.bus.startsWith('CAN')) };
    open(p);
    defineSignal(); next(); defineMessage(); next();
    expect(badge('FCC-A')).toBe('Definition missing');
    fireEvent.click(route('FCC-A').getByRole('button', { name: 'Quick add a bus: only what this route needs' }));
    type('Bus name', 'CAN-H');
    expect(['ADC-1', 'FCC-A', 'FCC-B'].map((id) => (screen.getByLabelText(`Port of ${id}`) as HTMLSelectElement).value)).toEqual(['CAN2', 'CAN2', 'CAN2']);
    press('Stage and return');
    expect([badge('FCC-A'), badge('FCC-B')]).toEqual(['Compatible', 'Compatible']);
    press('Discard draft');
    press('Discard draft');
    expect(now.project).toBe(p);
    expect(currentDraft()).toBeUndefined();
  });
});

describe('the port table on LRUs, which the setup shares', () => {
  it('takes a new port with no ID yet and says it needs one', () => {
    open(hardware(), ['descriptions']);
    press('Add a description');
    press('Start with the part and its ports');
    type('Name', 'Box');
    press('Add port');
    press('Apply');
    expect(screen.getByText('Give every port an ID.')).toBeTruthy();
  });
});

describe('the draft', () => {
  it('takes the focus to the first field that is wrong', async () => {
    open(hardware());
    press('Add signal');
    next();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true');
    expect(title()).toBe('Define the signal');
  });
  it('keeps what was typed on Back, and says what to confirm again after a change', () => {
    open(hardware());
    defineSignal(); next(); defineMessage(); next(); onlyCanB(); next(); assign();
    press('Back'); press('Back'); press('Back');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Probe Heater Current');
    type(/^Highest value/, '30');
    next(); next(); next();
    expect(title()).toBe('Assign it to a frame');
    expect((screen.getByLabelText(/^Frame ID/) as HTMLInputElement).value).toBe('0x190');
    expect(screen.getAllByText(/needs 30 A/).length).toBeGreaterThan(0);
  });
  it.each([1, 2, 3, 4, 5])('can be cancelled at step %i, and leaves the project as it was', (at) => {
    const p = hardware();
    open(p);
    defineSignal();
    if (at > 1) next();
    if (at > 2) { defineMessage(); next(); }
    if (at > 3) { onlyCanB(); next(); }
    if (at > 4) { assign(); press('Continue to review'); }
    press('Discard draft');
    press('Keep editing');
    expect(currentDraft()).toBeTruthy();
    press('Discard draft');
    press('Discard draft');
    expect([now.project === p, now.edits, currentDraft()]).toEqual([true, 0, undefined]);
    expect(title()).toBe('Signal catalogue');
  });
  it('puts the catalogue search back on return', () => {
    open(hardware());
    fireEvent.change(screen.getByPlaceholderText(/^Name, ID, unit, message/), { target: { value: 'mach' } });
    press('Add signal');
    press('Discard draft');
    expect((screen.getByPlaceholderText(/^Name, ID, unit, message/) as HTMLInputElement).value).toBe('mach');
  });
  it('starts from a message with that message chosen, and goes back to it', () => {
    open(hardware(), ['messages', 'ICD-MSG-0142']);
    press('Add signal from catalogue');
    // The choice of an existing signal is open at once (#381).
    expect(screen.getByRole('button', { name: 'Reuse one from the catalogue' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: /ICD-SIG-0621/ }));
    next();
    expect((screen.getByLabelText('Existing message') as HTMLSelectElement).value).toBe('ICD-MSG-0142');
    press('Discard draft');
    press('Discard draft');
    expect(parseHash(window.location.hash)).toEqual({ screen: 'messages', param: 'ICD-MSG-0142' });
  });
  it('is kept while a finding is looked at elsewhere', () => {
    open(setDeviceSampling(hardware(), 'FCC-B', { rateHz: null }));
    toReview();
    expect(screen.getAllByText('Not set').length).toBeGreaterThan(0);
    expect(screen.queryByText('+9.87 ms')).toBeTruthy();
    expect(screen.getAllByText('Not known').length).toBeGreaterThan(0);
    act(() => navigate('devices', 'FCC-B'));
    press('Back to the draft');
    expect(title()).toBe('Review and apply');
    expect(currentDraft()!.draft.signal.name).toBe('Probe Heater Current');
  });
});

describe('apply', () => {
  it('happens once however often it is pressed', () => {
    open(hardware());
    toReview();
    const button = screen.getByRole('button', { name: 'Apply to working copy' });
    act(() => { button.click(); button.click(); button.click(); });
    expect(now.edits).toBe(1);
    expect(now.project.signals.filter((s) => s.name === '[Probe Heater Current]')).toHaveLength(1);
  });
  it('is its own undo step after unrelated unsaved edits', () => {
    open(hardware());
    act(() => now.update((p) => ({ ...p, devices: p.devices.map((d) => (d.id === 'DCU' ? { ...d, title: 'Renamed' } : d)) })));
    const edited = now.project;
    toReview();
    press('Apply to working copy');
    expect(now.edits).toBe(2);
    act(() => now.undo());
    expect(now.project).toBe(edited);
  });
  it('is refused when the project changed during the review, until the draft was checked again', () => {
    open(hardware());
    toReview();
    act(() => now.update((p) => ({ ...p, buses: p.buses.map((b) => (b.name === 'CAN-B' ? { ...b, loadLimitPct: 40 } : b)) })));
    expect(screen.getByText(/The project has changed since this draft was checked/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    press('Check against the project now');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(screen.getByText('0.00% to 0.26%, limit 40%')).toBeTruthy();
    press('Apply to working copy');
    expect(now.edits).toBe(2);
  });
  it('proposes a rate that is often enough for the specified delay', () => {
    open(hardware());
    defineSignal();
    type('Specified delay, ms, optional', '40');
    next(); defineMessage(); next(); onlyCanB(); next(); assign();
    expect((screen.getByLabelText('Transmit rate, Hz') as HTMLInputElement).value).toBe('25');
  });
  it('needs the open errors to be accepted', () => {
    open(hardware());
    defineSignal();
    type('End-to-end limit, ms, optional', '85');
    next(); defineMessage(); next(); onlyCanB(); next(); assign();
    // No rate would shorten the delay, so the required one is proposed.
    expect((screen.getByLabelText('Transmit rate, Hz') as HTMLInputElement).value).toBe('20');
    press('Continue to review');
    expect(screen.getAllByText('−5.13 ms')).toHaveLength(2);
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
    tick(/^Apply with this error open/);
    press('Apply to working copy');
    expect(now.edits).toBe(1);
  });
});

describe('another data folder', () => {
  const posted: ToHost[] = [];
  const send = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
  it('can never receive the draft', async () => {
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
    vi.resetModules();
    const { Shell: S } = await import('../src/webview/App');
    const store = await import('../src/webview/model/store');
    const router = await import('../src/webview/lib/router');
    const Watch = () => { now = store.useProject(); return null; };
    act(() => router.navigate('signals'));
    render(<store.ProjectProvider><Watch /><S /></store.ProjectProvider>);
    const p = hardware();
    send({ type: 'project', reason: 'load', session: 1, folder: '/a', revision: 'r1', project: p, user: 'T' } as ToWebview);
    toReview();
    send({ type: 'project', reason: 'load', session: 2, folder: '/b', revision: 'r1', project: sampleProject(), user: 'T' } as ToWebview);
    expect(screen.getByText('This draft belongs to another data folder')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apply to working copy' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check against the project now' })).toBeNull();
    // The folder it came from is opened again.
    send({ type: 'project', reason: 'load', session: 3, folder: '/a', revision: 'r1', project: hardware(), user: 'T' } as ToWebview);
    expect(now.edits).toBe(0);
    press('Check against the project now');
    press('Apply to working copy');
    expect(now.edits).toBe(1);
  });
});

describe('closing the workbench', () => {
  let posted: ToHost[];
  const send = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: m })));
  const drafts = () => posted.filter((m) => m.type === 'signalDraft');
  /** A webview that has just started: nothing in memory is left from the one before. */
  const start = async (p: Project, folder = '/a') => {
    cleanup();
    posted = [];
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void posted.push(m) }));
    vi.resetModules();
    const { Shell: S } = await import('../src/webview/App');
    const store = await import('../src/webview/model/store');
    const router = await import('../src/webview/lib/router');
    const Watch = () => { now = store.useProject(); return null; };
    act(() => router.navigate('signals'));
    render(<store.ProjectProvider><Watch /><S /></store.ProjectProvider>);
    send({ type: 'project', reason: 'load', session: 1, folder: folder || undefined, revision: 'r1', project: p, user: 'T' });
  };
  const lastText = () => { const m = drafts().at(-1)!; return m.type === 'signalDraft' ? m.text : undefined; };
  const back = (text: string) => send({ type: 'signalDraft', session: 1, text });

  it('keeps the draft at its step, checks it again, and it can be applied', async () => {
    await start(hardware());
    // Nothing is said while there is nothing to keep, or a draft kept from before would be cleared.
    press('Add signal');
    expect(drafts()).toEqual([]);
    press('Discard draft');
    toReview();
    const text = lastText()!;
    await start(hardware());
    expect(drafts()).toEqual([]);
    back(text);
    expect(screen.getByText(/Adding a signal: \[Probe Heater Current\]\. The draft is kept, at step 5 of 5/)).toBeTruthy();
    expect(now.dirty).toBe(false);
    press('Back to the draft');
    expect(title()).toBe('Review and apply');
    expect(screen.getByText('This draft was kept while the workbench was closed.')).toBeTruthy();
    press('Apply to working copy');
    expect(now.edits).toBe(1);
    // It is in the project now, whose unsaved edits are guarded themselves.
    expect(lastText()).toBeUndefined();
    act(() => now.undo());
    expect(lastText()).toBeTruthy();
  });
  it('opens a draft kept before a signal had a fastest change', async () => {
    await start(hardware());
    defineSignal();
    const old = JSON.parse(lastText()!);
    for (const d of [old.draft, old.initial]) delete d.signal.maxRate;
    await start(hardware());
    back(JSON.stringify(old));
    press('Back to the draft');
    expect((screen.getByLabelText(/^Fastest change/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Probe Heater Current');
  });
  it('gives the draft another ID when its own was taken, and says so', async () => {
    await start(hardware());
    defineSignal();
    const text = lastText()!;
    const p = hardware();
    const id = JSON.parse(text).draft.ids.signal as string;
    const after = id.replace(/\d+$/, (n) => String(Number(n) + 1).padStart(4, '0'));
    await start({ ...p, signals: [...p.signals, { id, name: '[Other]', type: 'bool' }] });
    back(text);
    press('Back to the draft');
    expect(screen.getByText(new RegExp(`${id} was taken in the meantime\\. The signal is now ${after}`))).toBeTruthy();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Probe Heater Current');
  });
  it('moves the draft along when the project it was started in gets its first folder', async () => {
    await start(hardware(), '');
    defineSignal();
    expect(JSON.parse(lastText()!).folder).toBeUndefined();
    send({ type: 'savedAs', session: 1, version: 0, revision: 'r2', project: hardware(), folder: '/new' });
    expect(screen.queryByText(/It cannot be applied here/)).toBeNull();
    const text = lastText()!;
    expect(JSON.parse(text).folder).toBe('/new');
    await start(hardware(), '/new');
    back(text);
    press('Back to the draft');
    expect(screen.queryByText(/It cannot be applied here/)).toBeNull();
  });
  it('holds a draft of another folder back, and forgets one that is discarded', async () => {
    await start(hardware());
    defineSignal();
    const text = lastText()!;
    await start(hardware(), '/b');
    back(text);
    press('Back to the draft');
    expect(screen.getByText(/was started in \/a\. It cannot be applied here/)).toBeTruthy();
    expect(lastText()).toBeTruthy();
    press('Discard draft');
    expect(lastText()).toBeUndefined();
  });
  it.each([['no JSON', '{"draft":'], ['another shape', '{"folder":"/a","draft":{"ids":{}},"step":1}']])('says when it cannot be read: %s', async (_what, text) => {
    await start(hardware());
    back(text);
    expect(screen.getByRole('alert').textContent).toMatch(/could not be read, so it was not put back/);
    expect(drafts()).toEqual([{ type: 'signalDraft' }]);
    press('Add signal');
    expect(title()).toBe('Define the signal');
  });
});
