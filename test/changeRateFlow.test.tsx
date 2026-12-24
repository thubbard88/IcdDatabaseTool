import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { CHANGE_RATE, rateGuide } from '../src/webview/lib/changeRateSession';
import { navigate, parseHash } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { settled } from '../src/storage/names';
import { CAN, ETH, shared as bare } from './rateFixture';
import { CAS, REF } from './timingFixture';

/* Issue #139 through the whole app: from a signal or a path in Timing to one undoable edit, and back. */

/** With permanent IDs, as every project that was read from disk has. */
const shared = () => settled(bare());

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, ...at: Parameters<typeof navigate>) => {
  act(() => navigate(...at));
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const next = () => press(/^Continue/);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string | RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
const tick = (name: string | RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const place = () => parseHash(window.location.hash);
const frame = (name: RegExp) => within(screen.getByRole('region', { name }));
const accept = () => { const box = screen.queryByRole('checkbox', { name: /^Apply with th/ }); if (box && !(box as HTMLInputElement).checked) fireEvent.click(box); };
const NEEDS = /^Change the rate that the signal needs/;
const START = 'Change rate step by step';
const rates = (p: Project) => Object.fromEntries(p.realizations.flatMap((r) => r.frames.map((f) => [f.id, f.rateHz])));

beforeEach(() => { rateGuide.end(); vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { cleanup(); rateGuide.end(); vi.restoreAllMocks(); });

const chooseCan = () => {
  type('Rate, Hz', '100'); next();
  fireEvent.click(frame(/CAN-A/).getByRole('checkbox'));
};
const toReview = () => { chooseCan(); next(); next(); };

describe('from Timing', () => {
  const at = ['timing', CAS, { ...REF, tab: 'bus' }] as const;

  it('changes one frame in one edit, and goes back to the very path', () => {
    const p = shared();
    open(p, ...at);
    press(START);
    expect(place()).toMatchObject({ screen: 'signals', param: CHANGE_RATE });
    expect(title()).toBe('Propose a rate');
    chooseCan();
    expect(frame(/CAN-A/).getByText('The path you came from')).toBeTruthy();
    expect(frame(/CAN-A/).getByText('Also in this frame: [Static_Pressure] (25 Hz).')).toBeTruthy();
    expect(frame(/CAN-A/).getByText('Received by RX-1, RX-2.')).toBeTruthy();
    next();
    expect(title()).toBe('Compare with the design');
    expect(screen.getByText(/does not shorten the end-to-end delay to RX-1 on CAN-A/)).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Bus load' })).getAllByRole('rowheader').map((x) => x.textContent)).toEqual(['CAN-A']);
    next();
    const rows = within(screen.getByRole('table', { name: 'Records that change' })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('50 Hz100 Hz');
    expect(now.project).toBe(p);
    accept();
    press('Apply to working copy');
    expect(rates(now.project)).toEqual({ ...rates(p), [CAN]: 100 });
    expect(now.edits).toBe(1);
    press('Undo this change');
    expect(now.project).toBe(p);
    accept();
    press('Apply to working copy');
    press('Close');
    expect(place()).toMatchObject({ screen: 'timing', param: CAS, target: { ...REF, tab: 'bus' } });
    expect(rateGuide.current()).toBeUndefined();
  });

  it('reopens the analysis of the path it was about', () => {
    open(shared(), ...at);
    press(START); toReview(); accept(); press('Apply to working copy');
    press('Open its timing');
    expect(place()).toMatchObject({ screen: 'timing', param: CAS, target: { ...REF, tab: 'latency' } });
  });

  it('cannot apply what the bus cannot carry, and offers the way back to the frames', () => {
    const p = shared();
    open(p, ...at);
    press(START);
    type('Rate, Hz', '4000'); next();
    fireEvent.click(frame(/CAN-A/).getByRole('checkbox'));
    next();
    expect(screen.getByText('This schedule cannot be used')).toBeTruthy();
    next();
    expect(title()).toBe('Compare with the design');
    press('Change the frames');
    expect(title()).toBe('Choose the frames to change');
    expect(value('Frame rate, Hz')).toBe('4000');
    expect(now.project).toBe(p);
  });
});

describe('from a signal', () => {
  it('changes only what the signal needs, and shows the paths that are then too slow', () => {
    const p = shared();
    open(p, 'signals', CAS);
    press(START);
    type('Rate, Hz', '100');
    expect(screen.getByText('That is every 10 ms')).toBeTruthy();
    tick(NEEDS); next();
    expect(screen.getAllByText('Too slow: it is sent at 50 Hz, and the signal would need 100 Hz.')).toHaveLength(2);
    next();
    expect(screen.getByText(/^No frame changes\. Only the rate/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'New findings' })).toBeTruthy();
    next();
    expect(screen.getByText(/^No frame is changed\./)).toBeTruthy();
    accept(); press('Apply to working copy');
    expect(now.project.realizations).toEqual(p.realizations);
    expect(now.project.signals.find((s) => s.id === CAS)!.rateHz).toBe(100);
    press('Close');
    expect(place()).toMatchObject({ screen: 'signals', param: CAS });
  });

  it('leads to the new signal where the old one is in a baseline', () => {
    const p = settled(sampleProject());
    open(p, 'signals', CAS);
    press(START);
    type('Rate, Hz', '100'); tick(NEEDS); next(); next(); next();
    const said = () => /replaced by (\S+)/.exec(screen.getByRole('heading', { name: /^The signal is replaced by/ }).textContent!)![1];
    const first = said();
    accept(); press('Apply to working copy');
    expect(now.project.signals.some((s) => s.id === first)).toBe(true);
    press('Undo this change');
    expect(now.project).toBe(p);
    // An ID that was in use is not given out again, and the review names the new one.
    const id = said();
    expect(id).not.toBe(first);
    accept(); press('Apply to working copy');
    press('Close');
    expect(place()).toMatchObject({ screen: 'signals', param: id });
  });

  it('keeps what was entered on the way back, and leaves the project alone when it is cancelled', () => {
    const p = shared();
    open(p, 'signals', CAS);
    press(START);
    toReview();
    press('Back'); press('Back');
    expect(title()).toBe('Choose the frames to change');
    expect(value('Frame rate, Hz')).toBe('100');
    press('Back');
    expect(value('Rate, Hz')).toBe('100');
    press('Cancel draft');
    press('Discard the draft');
    expect(place()).toMatchObject({ screen: 'signals', param: CAS });
    expect(now.project).toBe(p);
    expect(rateGuide.current()).toBeUndefined();
  });

  it('stays at the first step without a rate, and says what is missing', () => {
    open(shared(), 'signals', CAS);
    press(START);
    next();
    expect(title()).toBe('Propose a rate');
    expect(screen.getAllByText('Enter a rate above zero, in Hz.').length).toBeGreaterThan(0);
  });

  it('is judged again when the project changes during the review', () => {
    const p = shared();
    open(p, 'signals', CAS);
    press(START);
    toReview(); accept();
    act(() => now.update((q) => ({ ...q, realizations: q.realizations.map((r) => ({ ...r, frames: r.frames.map((f) => (f.id === CAN ? { ...f, rateHz: 80 } : f)) })) })));
    const button = screen.queryByRole('button', { name: 'Apply to working copy' }) as HTMLButtonElement | null;
    if (button && !button.disabled) fireEvent.click(button);
    expect(rates(now.project)[CAN]).toBe(80);
    press('Check against the project now');
    expect(rateGuide.current()!.base).toBe(now.project);
    expect(rateGuide.current()!.draft.frames).toEqual({ [CAN]: null });
    expect(rates(now.project)[ETH]).toBe(50);
  });
});

describe('by a command', () => {
  it('starts on the signal that was chosen, and asks before it drops another draft', () => {
    open(shared(), 'signals', CHANGE_RATE, { show: 'new', signal: CAS });
    expect(value('Signal')).toBe(CAS);
    type('Rate, Hz', '100');
    act(() => navigate('signals', CHANGE_RATE, { show: 'new', signal: 'ICD-SIG-7001' }));
    expect(rateGuide.current()!.draft).toMatchObject({ signalId: CAS, rate: '100' });
    expect(rateGuide.current()!.asked).toBeTruthy();
  });
});
