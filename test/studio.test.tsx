import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToHost, ToWebview } from '../src/storage/messages';
import { Shell } from '../src/webview/App';
import { navigate, parseHash } from '../src/webview/lib/router';
import type { Target } from '../src/core/places';
import { screenLabel } from '../src/core/places';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/core/model/types';
import { fixture, REF, withSignal } from './timingFixture';
import { wholeOf } from './handedOver';

/* The workflow of issue #20 through the whole app: finding, comparison, frame, one edit, and back to the list. */

let now: ReturnType<typeof useProject>;
const Grab = () => { now = useProject(); return null; };
const open = (p: Project, hash: string) => {
  // Set through the router: it holds the route, and the hash follows.
  const { screen: to, param, target } = parseHash(hash);
  navigate(to, param, target);
  return render(<ProjectProvider initial={p}><Grab /><Shell /></ProjectProvider>);
};
const route = () => parseHash(window.location.hash);
const views = () => within(screen.getByRole('navigation', { name: /^Views of/ }));
const tab = (name: string) => fireEvent.click(views().getByRole('link', { name }));
const active = () => views().getByRole('link', { current: 'page' }).textContent;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const compare = (row: string) => [...within(screen.getByRole('region', { name: 'Exact values' })).getByRole('rowheader', { name: row }).closest('tr')!.querySelectorAll('td')].map((c) => c.textContent);
const inspector = () => within(screen.getByRole('region', { name: 'Field inspector' }));
const rate = () => now.project.realizations[0].frames[0].rateHz;
const reads = () => now.project.devices.find((d) => d.id === 'RX-2')!.sampling!.rateHz;

const MSG = 'ICD-MSG-0142';
const PHY = { realization: 'ICD-PHY-0301', frame: 'ICD-PHY-0301-F1' };
const two = () => fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 100 } });

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('from a late signal to one edit and back', () => {
  it('compares, applies once, comes back to the list resolved, and Undo brings the finding back', () => {
    open(withSignal(two(), { endToEndMs: 28 }), '#/checks');
    press('Errors 1');
    press('AirData on CAN-A');
    fireEvent.click(screen.getAllByRole('link', { name: 'Compare rates: [Calibrated Airspeed] to RX-2' })[0]);
    expect(route()).toEqual({ screen: 'timing', param: REF.signal, target: { ...REF, receiver: 'RX-2', finding: 'latency:R-CAS' } });
    expect(active()).toBe('Timing');

    // What the publisher takes is stated, so sending more often is no help here. Reading more often is.
    type('Frame rate, Hz', '100');
    expect(compare('Slowest modelled delay')).toEqual(['31.30 ms', '31.30 ms']);
    type('Frame rate, Hz', '50');
    type('RX-2 sample rate, Hz', '200');
    expect(compare('Slowest modelled delay')).toEqual(['31.30 ms', '26.30 ms']);
    expect(now.dirty).toBe(false);
    press('Preview changes');
    press('Apply');
    expect([reads(), now.edits, now.dirty]).toEqual([200, 1, true]);
    expect(screen.getByRole('region', { name: 'Review' }).textContent).toMatch(/Resolved:/);

    press('Back to Checks');
    expect(screen.getByText(/Resolved: the checks no longer find a problem with AirData on CAN-A/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Errors 0' }).getAttribute('aria-pressed')).toBe('true');
    act(() => now.undo());
    expect([reads(), now.edits, now.dirty]).toEqual([100, 0, false]);
    expect(screen.getByRole('button', { name: 'Errors 1' })).toBeTruthy();
  });

  it('finds a frame too slow for the specified delay, with no end-to-end limit set, and one edit settles it', () => {
    open(withSignal(two(), { latencyMs: 10, endToEndMs: undefined }), '#/checks');
    press('Errors 1');
    expect(screen.getByText(/A value can wait 20 ms, one period at 50 Hz, before it is sent\. That is longer than the specified delay of 10 ms, which needs 100 Hz or faster\./)).toBeTruthy();
    act(() => navigate('timing', REF.signal, { ...REF, receiver: 'RX-2' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Rate optimization' }));
    press('Try 100 Hz');
    expect(compare('Rate for the specified delay')[1]).toMatch(/^OK/);
    press('Preview changes');
    press('Apply');
    expect([rate(), now.edits]).toEqual([100, 1]);
    act(() => navigate('checks'));
    expect(screen.getByRole('button', { name: 'Errors 0' })).toBeTruthy();
  });

  it('keeps an applied candidate through Save', async () => {
    const sent: ToHost[] = [];
    vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: (m: ToHost) => void sent.push(m) }));
    vi.resetModules();
    const { Shell: S } = await import('../src/webview/App');
    const store = await import('../src/webview/model/store');
    const router = await import('../src/webview/lib/router');
    render(<store.ProjectProvider><S /></store.ProjectProvider>);
    const load: ToWebview = { type: 'project', reason: 'load', session: 1, revision: 'r1', project: fixture(), folder: '/data/1', user: 'me' };
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: load })); });
    act(() => router.navigate('timing', REF.signal, REF));
    fireEvent.click(screen.getByRole('tab', { name: 'Rate optimization' }));
    type('Frame rate, Hz', '100');
    press('Preview changes');
    press('Apply');
    expect(sent.some((m) => m.type === 'save')).toBe(false);
    press('Save');
    const saved = sent.find((m) => m.type === 'save') as Extract<ToHost, { type: 'save' }>;
    expect((wholeOf(saved, fixture()) as Project).realizations[0].frames[0].rateHz).toBe(100);
  });
});

describe('the three views', () => {
  it('keep realization, frame, signal, field and receiver', () => {
    open(sampleProject(), `#/messages/${MSG}?realization=${PHY.realization}&frame=${PHY.frame}&field=SAT`);
    expect(inspector().getByRole('heading', { name: '[Static Air Temp]' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Receiver'), { target: { value: 'FCC-B' } });
    tab('Checks');
    expect(route()).toMatchObject({ screen: 'checks', param: MSG, target: { ...PHY, field: 'SAT', receiver: 'FCC-B' } });
    expect(active()).toBe('Checks');
    expect(document.activeElement).toBe(views().getByRole('link', { name: 'Checks' }));
    tab('Messages');
    expect(inspector().getByRole('heading', { name: '[Static Air Temp]' })).toBeTruthy();
    expect((screen.getByLabelText('Receiver') as HTMLSelectElement).value).toBe('FCC-B');
    expect([now.edits, now.dirty]).toEqual([0, false]);
  });

  it('have the names of the screens they open, and the README uses no others (#251)', () => {
    open(sampleProject(), `#/checks/${MSG}?realization=${PHY.realization}`);
    const names = within(views().getByRole('link', { name: 'Checks' }).parentElement!).getAllByRole('link').map((x) => x.textContent);
    expect(names).toEqual(['messages', 'timing', 'checks'].map(screenLabel));
    const readme = readFileSync('README.md', 'utf8');
    for (const old of [/frame layout/i, /timing lab/i, /review queue/i]) { expect(readme).not.toMatch(old); expect(document.body.textContent).not.toMatch(old); }
  });

  it('go from the timing of one receiver to its field and back', () => {
    const at: Target = { ...PHY, signal: 'ICD-SIG-0611', receiver: 'FCC-B' };
    open(sampleProject(), '#/checks');
    act(() => navigate('timing', at.signal, at));
    tab('Messages');
    expect(inspector().getByRole('heading', { name: '[Calibrated Airspeed]' })).toBeTruthy();
    tab('Timing');
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] to FCC-B' })).toBeTruthy();
  });

  it('from the list, open what all places of the finding have in common, and come back to the same finding', () => {
    open(two(), '#/checks');
    press('AirData on CAN-A');
    tab('Timing');
    // Two receivers are late, so the one shown is labelled as a default.
    expect(route().target).toMatchObject({ realization: 'R-CAS', frame: 'R-CAS-F1', signal: REF.signal, finding: 'latency:R-CAS' });
    expect(route().target!.receiver).toBeUndefined();
    expect(screen.getByText(/Default selection/)).toBeTruthy();
    tab('Checks');
    expect(screen.getByRole('button', { name: 'AirData on CAN-A' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Whole project' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('a finding looked at earlier does not take over a link that names another message', () => {
    open(sampleProject(), '#/checks');
    fireEvent.click(screen.getAllByRole('button', { name: 'AirData_Status on CAN-A' })[0]);
    fireEvent.click(screen.getByRole('link', { name: 'Compare rates: [Calibrated Airspeed] to FCC-A' }));
    act(() => navigate('messages', 'ICD-MSG-0150'));
    tab('Checks');
    expect(screen.getByRole('button', { name: 'Only FCC_ModeCmd' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('offer no timing where no realization is chosen, and say why', () => {
    const p = sampleProject();
    open({ ...p, realizations: p.realizations.filter((r) => r.messageId !== MSG) }, `#/messages/${MSG}`);
    const timing = views().getByText('Timing');
    expect(timing.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(/It is on no bus yet, so there is no timing/)).toBeTruthy();
    tab('Checks');
    expect(route()).toEqual({ screen: 'checks', param: MSG });
  });

  it('are not shown on the whole-project list with no message in question', () => {
    open(two(), '#/checks');
    act(() => navigate('buses'));
    expect(screen.queryByRole('navigation', { name: /^Views of/ })).toBeNull();
  });
});

describe('a sampling rate that is not set', () => {
  it('links to the sampling of that LRU, and keeps the way back', () => {
    open(sampleProject(), '#/checks');
    act(() => navigate('timing', 'ICD-SIG-0611', { ...PHY, signal: 'ICD-SIG-0611', receiver: 'FCC-B', finding: 'latency:ICD-PHY-0301' }));
    fireEvent.click(screen.getAllByRole('link', { name: 'Not configured: set the sampling of FCC-B' })[0]);
    expect(route()).toEqual({ screen: 'devices', param: 'FCC-B', target: { receiver: 'FCC-B', finding: 'latency:ICD-PHY-0301' } });
    expect(document.activeElement).toBe(screen.getByLabelText('Sample rate, Hz'));
    expect(screen.getByRole('button', { name: 'Back to Checks' })).toBeTruthy();
  });
});
