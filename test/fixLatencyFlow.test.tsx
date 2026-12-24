import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settled } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { rateGuide } from '../src/webview/lib/changeRateSession';
import { FIX_LATENCY, fixGuide } from '../src/webview/lib/fixLatencySession';
import { setFrame } from '../src/webview/lib/frames';
import { navigate, parseHash } from '../src/webview/lib/router';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Device, Project } from '../src/webview/model/types';
import { CAS, fixture, REF, withSignal } from './timingFixture';

/* Issue #140 through the whole app: from a delivery, a finding or a path to one undoable edit, and back or on to the next. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, ...at: Parameters<typeof navigate>) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const next = () => press(/^Continue/);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const place = () => parseHash(window.location.hash);
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box && !(box as HTMLInputElement).checked) fireEvent.click(box); };

const LATE = { ...REF, receiver: 'RX-2' };
const START = /^Resolve step by step/;
const READS = 'RX-2 reads at, Hz';
const two = (limit = 40, rx2: Device['sampling'] = { method: 'zoh', rateHz: 25 }): Project =>
  settled(withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': rx2 }), { latencyMs: 20, endToEndMs: limit }));
const reads = (p: Project) => p.devices.find((d) => d.id === 'RX-2')!.sampling?.rateHz;
const TIMING = ['timing', CAS, { ...LATE, tab: 'bus' }] as const;
const toReview = () => { next(); press('Use: RX-2 reads at 100 Hz'); next(); next(); };

const clean = () => { fixGuide.end(); rateGuide.end(); };
beforeEach(() => { clean(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); clean(); vi.restoreAllMocks(); });

describe('from Timing', () => {
  it('corrects the path in one edit, says how it stands then, and goes back to it', () => {
    const p = two();
    open(p, ...TIMING);
    press(START);
    expect(place()).toMatchObject({ screen: 'timing', param: FIX_LATENCY });
    expect(title()).toBe('Find out why');
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
    expect(screen.getByText('Receiver sampling wait: 40.00 ms, 65%')).toBeTruthy();
    toReview();
    expect(title()).toBe('Review and apply');
    expect(within(screen.getByRole('table', { name: 'Records that change' })).getAllByRole('row')[1].textContent).toBe('RX-2Sampling rate25 Hz100 Hz');
    expect(screen.getByText(/^No end-to-end limit and no specified delay is changed/)).toBeTruthy();
    expect(now.project).toBe(p);
    accept(); press('Apply to working copy');
    expect([reads(now.project), now.edits]).toEqual([100, 1]);
    expect(now.project.signals).toEqual(p.signals);
    expect(screen.getByText(/^Estimated: .*It is an estimate and not verified\./)).toBeTruthy();
    expect(screen.getByText('Checks finds no late delay on this path.')).toBeTruthy();
    press('Undo this correction');
    expect(now.project).toBe(p);
    accept(); press('Apply to working copy');
    press('Back to Timing');
    expect(place()).toMatchObject({ screen: 'timing', param: CAS, target: { ...LATE, tab: 'bus' } });
    expect(fixGuide.current()).toBeUndefined();
  });

  it('does not offer it for a path that is within its limit', () => {
    open(two(), 'timing', CAS, REF);
    expect(screen.queryByRole('button', { name: START })).toBeNull();
  });

  it('shows the other receiver and the bus in the comparison', () => {
    open(two(), ...TIMING);
    press(START); next(); type(READS, '100'); next();
    expect(title()).toBe('Compare with the design');
    const rows = within(screen.getByRole('region', { name: 'Receivers compared' })).getAllByRole('rowheader').map((x) => x.textContent);
    expect(rows.map((x) => /to (RX-\d)/.exec(x!)![1])).toEqual(['RX-1', 'RX-2']);
    expect(within(screen.getByRole('table', { name: 'Bus load' })).getByRole('rowheader').textContent).toBe('CAN-A');
  });

  it('changes a frame rate in the steps for that, and comes back to the same path', () => {
    open(two(), ...TIMING);
    press(START); next();
    press('Change the frame rate step by step');
    expect(title()).toBe('Propose a rate');
    expect(rateGuide.current()!.draft.ref).toEqual(LATE);
    type('Rate, Hz', '100'); next();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Send this frame at/ }));
    next(); next(); accept(); press('Apply to working copy'); press('Close');
    expect(place()).toMatchObject({ screen: 'timing', param: FIX_LATENCY });
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
    expect(fixGuide.current()!.base).toBe(now.project);
    expect(screen.queryByText(/The project has changed since/)).toBeNull();
  });
});

describe('from Checks', () => {
  it('starts from one place of the finding, and says what became of it on the way back', async () => {
    const finding = 'latency:R-CAS';
    open(two(), 'checks', undefined, { finding });
    press(/^Resolve step by step: .*RX-2/);
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
    toReview(); accept(); press('Apply to working copy');
    press('Back to the finding');
    expect(place().screen).toBe('checks');
    await waitFor(() => expect(screen.getByText(/^Resolved: the checks no longer find a problem with AirData on CAN-A/)).toBeTruthy());
  });
});

describe('from Health', () => {
  const at = ['health', 'latency', { verdict: 'Failed' }] as const;
  it('goes on to the next open delivery, and back to the list it came from', async () => {
    // RX-1 has 26.3 ms and RX-2 61.3 ms of 25 ms.
    open(two(25), ...at);
    await waitFor(() => expect(screen.getAllByRole('button', { name: START })).toHaveLength(2));
    press(/^Resolve step by step: .*to RX-1/);
    expect(fixGuide.current()!.draft.ref).toEqual(REF);
    next(); type('RX-1 reads at, Hz', '500'); next();
    expect(screen.getByRole('heading', { name: 'Late now, and still late' })).toBeTruthy();
    next(); accept(); press('Apply to working copy');
    press(/^Next: .* to RX-2 on CAN-A, late/);
    expect(title()).toBe('Find out why');
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
    press('Cancel draft');
    expect(place()).toMatchObject({ screen: 'health', param: 'latency', target: { verdict: 'Failed' } });
  });

  it('leads to what is missing and comes back to the same path, which can then be corrected', async () => {
    open(two(40, { method: 'zoh' }), 'health', 'latency', { verdict: 'Unassessed' });
    await waitFor(() => screen.getByRole('button', { name: START }));
    press(START);
    expect(screen.getByText('Something is missing or cannot be right')).toBeTruthy();
    next();
    expect(title()).toBe('Find out why');
    fireEvent.click(screen.getAllByRole('link', { name: 'Edit the sampling of RX-2' })[0]);
    expect(place()).toMatchObject({ screen: 'devices', param: 'RX-2' });
    act(() => now.update((q) => setDeviceSampling(q, 'RX-2', { rateHz: 25 })));
    press('Back to the draft');
    expect(place()).toMatchObject({ screen: 'timing', param: FIX_LATENCY });
    expect(fixGuide.current()!.draft).toMatchObject({ ref: LATE });
    expect(screen.queryByText('Something is missing or cannot be right')).toBeNull();
    expect(screen.getByText('Receiver sampling wait: 40.00 ms, 65%')).toBeTruthy();
    toReview();
    expect(title()).toBe('Review and apply');
  });

  it('names an invalid jitter in another frame, and leads there', async () => {
    open(setFrame(two(), 'R-1-F1', { jitterMs: -5 }), 'health', 'latency', { verdict: 'Unassessed' });
    await waitFor(() => screen.getAllByRole('button', { name: START }));
    fireEvent.click(screen.getAllByRole('button', { name: START })[1]);
    fireEvent.click(screen.getByRole('link', { name: 'Edit R-1-F1' }));
    expect(place()).toMatchObject({ screen: 'messages', param: 'M-1', target: { realization: 'R-1', frame: 'R-1-F1' } });
  });
});

describe('the draft', () => {
  it('keeps what was entered on the way back, and leaves the project alone when it is cancelled', () => {
    const p = two();
    open(p, ...TIMING);
    press(START); toReview();
    press('Back'); press('Back');
    expect(value(READS)).toBe('100');
    press('Cancel draft'); press('Discard the draft');
    expect(place()).toMatchObject({ screen: 'timing', param: CAS, target: LATE });
    expect(now.project).toBe(p);
  });

  it('is judged again when the project changes during the review', () => {
    open(two(), ...TIMING);
    press(START); toReview(); accept();
    act(() => now.update((q) => withSignal(q, { latencyMs: 35 })));
    const button = screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    press('Check against the project now');
    expect(fixGuide.current()!.draft.receiverHz).toBe('100');
    expect(reads(now.project)).toBe(25);
    // The steps rest on the old delay, so they are confirmed again.
    expect((screen.getByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says what is in the way where nothing is enough', () => {
    open(two(20), ...TIMING);
    press(START); next();
    expect(screen.getByText('No change that can be tried here is enough')).toBeTruthy();
    expect(screen.getByText(/would have to be ready sooner, which is another specification/)).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'What could mend it' })).toBeNull();
  });

  it('starts by a command on the exact path, and by its address with a list to choose from', () => {
    open(two(), 'timing', FIX_LATENCY, { show: 'new', ...LATE });
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
    cleanup(); clean();
    open(two(), 'timing', FIX_LATENCY);
    next();
    expect(screen.getAllByText('Choose a delivery.').length).toBeGreaterThan(0);
    type('Delivery', Object.values(LATE).join('|'));
    expect(fixGuide.current()!.draft.ref).toEqual(LATE);
  });
});
