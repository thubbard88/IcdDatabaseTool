import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPreview, compare, previewOf } from '../src/webview/lib/timingCandidate';
import type { Target } from '../src/webview/lib/router';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';
import { Timing } from '../src/webview/screens/Timing';
import { fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';
import { settled } from '../src/storage/names';

const frameHz = (p: Project) => p.realizations[0].frames[0].rateHz;

describe('comparison', () => {
  it.each([
    [50, 9.8],
    [100, 11.15],
    [200, 13.85],
  ])('at %i Hz the load of #17 and #20 changes, and the delay does not', (hz, load) => {
    const cmp = compare(fixture(), REF, { frameHz: hz })!;
    const r = cmp.candidate.result!;
    expect(r.specifiedMs).toBe(20);
    expect(r.busMs!.worst).toBeCloseTo(1.3, 9);
    expect(r.sampling.sampleMs!.worst).toBe(5);
    expect(r.worstMs).toBeCloseTo(26.3, 9);
    expect(r.marginMs).toBeCloseTo(-6.3, 9);
    expect(cmp.candidate.load.pct).toBeCloseTo(load, 9);
    // The current side stays where it is.
    expect(cmp.current.result!.worstMs).toBeCloseTo(26.3, 9);
    expect(cmp.changed).toBe(hz !== 50);
    expect(cmp.changes).toHaveLength(hz === 50 ? 0 : 1);
  });
  it('a slower receiver changes that LRU only, on every path that uses it', () => {
    const p = fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 200 } });
    p.signals.push({ ...p.signals[0], id: 'S2', name: '[Second]' });
    p.messages[1].signalIds = ['S2'];
    p.roles['M-1'] = { TX: 'P', 'RX-1': 'S' };
    const cmp = compare(p, REF, { receiverHz: 100 })!;
    expect(cmp.candidate.result!.worstMs).toBeCloseTo(31.3, 9);
    expect(cmp.next.devices.find((d) => d.id === 'RX-2')).toBe(p.devices.find((d) => d.id === 'RX-2'));
    expect(cmp.affected.map((a) => [a.ref.signal, a.ref.receiver])).toEqual([[REF.signal, 'RX-1'], ['S2', 'RX-1']]);
  });
  it('explores a rate the bus cannot carry, and says why', () => {
    const over = compare(fixture(), REF, { frameHz: 2000 })!;
    expect(over.candidate.load.pct).toBeCloseTo(62.45, 9);
    expect(over.blocking).toEqual(['CAN-A would be at 62.45%, over its 50% load limit.']);
    const full = compare(fixture(), REF, { frameHz: 5000 })!;
    expect(full.blocking[0]).toMatch(/143\.45% of its capacity/);
    expect(full.candidate.result!.marginMs).toBeUndefined();
  });
  it('refuses a rate below the one required', () => {
    expect(compare(fixture(), REF, { frameHz: 20 })!.blocking[0]).toMatch(/needs 50 Hz and would be sent at 20 Hz/);
  });
});

describe('preview', () => {
  it('lists records, loads and other messages at the receiver, and changes nothing', () => {
    const p = fixture();
    p.roles['M-3'] = { TX: 'P', 'RX-1': 'S' };
    const before = JSON.stringify(p);
    const v = previewOf(p, REF, { frameHz: 100, receiverHz: 100, method: 'interp' })!;
    expect(v.changes.map((c) => [c.field, c.before, c.after])).toEqual([
      ['Frame rate', '50 Hz', '100 Hz'], ['Sampling rate', '200 Hz', '100 Hz'], ['Sampling method', 'Zero-order hold (ZOH)', 'Linear interpolation (interp)'],
    ]);
    expect(v.lrus).toEqual(['TX', 'RX-1']);
    expect(v.signals).toEqual(['[Calibrated Airspeed]']);
    expect(v.loads).toEqual([{ bus: 'CAN-A', before: '9.80%', after: '11.15%', ceiling: '50%' }]);
    expect(v.sharing.map((m) => m.name)).toEqual(['Other_M-3']);
    expect(JSON.stringify(p)).toBe(before);
    expect(previewOf(p, REF, { frameHz: 50, receiverHz: 200 })).toBeUndefined();
  });
  it('applies to the project it was worked out from and to no other', () => {
    const p = fixture();
    const v = previewOf(p, REF, { frameHz: 100 })!;
    expect(frameHz(applyPreview(p, v))).toBe(100);
    const later = { ...p, nextRelease: 'other' };
    expect(applyPreview(later, v)).toBe(later);
    expect(applyPreview(p, previewOf(p, REF, { frameHz: 5000 })!)).toBe(p);
  });
});

/** Shows the store next to the screen, and makes an edit elsewhere in the project. */
function Probe() {
  const { project, edits, dirty, undo, update } = useProject();
  return (
    <div>
      <p data-testid="state">{[frameHz(project), project.devices[1].sampling?.rateHz, edits, dirty].join(' ')}</p>
      <button type="button" onClick={undo}>undo</button>
      <button type="button" onClick={() => update((p) => ({ ...p, nextRelease: p.nextRelease + '+' }))}>edit elsewhere</button>
    </div>
  );
}
const open = (p: Project, target?: Target, param?: string) => {
  const view = render(<ProjectProvider initial={settled(p)}><Probe /><Timing param={param} target={target} /></ProjectProvider>);
  // The comparison has a tab of its own since #126. A link that fits no path has none to open.
  const rates = screen.queryByRole('tab', { name: 'Rate optimization' });
  if (rates) fireEvent.click(rates);
  return view;
};
const state = () => screen.getByTestId('state').textContent;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const exact = () => screen.getByRole('region', { name: 'Exact values' });
const cells = (label: string) => within(within(exact()).getByRole('rowheader', { name: label }).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);

describe('timing lab', () => {
  it('shows both sides with the same table, and Reset leaves the project alone', () => {
    open(withSignal(fixture(), { endToEndMs: 28 }), REF);
    expect(cells('Slowest modelled delay')).toEqual(['26.30 ms', '26.30 ms']);
    type('Frame rate, Hz', '100');
    expect(cells('Specified delay')).toEqual(['20.00 ms', '20.00 ms']);
    expect(cells('Bus access + transmission')).toEqual(['1.30 ms', '1.30 ms']);
    expect(cells('Receiver sampling wait')).toEqual(['5.00 ms', '5.00 ms']);
    expect(cells('Reconstruction delay')).toEqual(['0.00 ms', '0.00 ms']);
    expect(cells('End-to-end limit')).toEqual(['28.00 ms', '28.00 ms']);
    expect(cells('Margin')).toEqual(['+1.70 ms by estimate', '+1.70 ms by estimate']);
    expect(cells('Rate for the specified delay')).toEqual(['OK: Sent every 20 ms, within the specified delay of 20 ms', 'OK: Sent every 10 ms, within the specified delay of 20 ms']);
    expect(cells('Bus load')).toEqual(['OK: 9.80%, within the 50% ceiling', 'OK: 11.15%, within the 50% ceiling']);
    // An estimate within the limit is not shown as a pass.
    expect(within(exact()).getAllByText('+1.70 ms by estimate')[1].className).toBe('warn');
    type('RX-1 sample rate, Hz', '100');
    expect(cells('Margin')).toEqual(['+1.70 ms by estimate', '−3.30 ms, over by estimate']);
    expect(cells('Receiver sampling wait')).toEqual(['5.00 ms', '10.00 ms']);
    press('Reset');
    expect(cells('Slowest modelled delay')).toEqual(['26.30 ms', '26.30 ms']);
    expect(state()).toBe('50 200 0 false');
    expect((screen.getByRole('button', { name: 'Preview changes' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('previews without an edit, applies as one Undo step and stays unsaved', () => {
    open(fixture(), REF);
    type('Frame rate, Hz', '100');
    type('RX-1 sample rate, Hz', '400');
    press('Preview changes');
    expect(state()).toBe('50 200 0 false');
    expect(within(screen.getByRole('table', { name: 'Changed records' })).getAllByRole('row')).toHaveLength(3);
    press('Apply');
    expect(state()).toBe('100 400 1 true');
    expect(screen.getByRole('status').textContent).toMatch(/one edit. It is not saved yet/);
    press('undo');
    expect(state()).toBe('50 200 0 false');
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('refuses a stale preview until it is recalculated', () => {
    open(fixture(), REF);
    type('Frame rate, Hz', '100');
    press('Preview changes');
    press('edit elsewhere');
    expect(screen.getByRole('alert').textContent).toMatch(/has changed since this preview/);
    const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(apply);
    expect(state()).toBe('50 200 1 true');
    press('Recalculate');
    press('Apply');
    expect(state()).toBe('100 200 2 true');
  });

  it('keeps an over-capacity candidate to look at but not to apply', () => {
    open(fixture(), REF);
    type('Frame rate, Hz', '5000');
    expect(screen.getByText('Not feasible, for exploring only')).toBeTruthy();
    expect(cells('Margin')[1]).toBe('No finite margin');
    press('Preview changes');
    expect((screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled).toBe(true);
    type('Frame rate, Hz', '0');
    expect(screen.getByRole('alert').textContent).toMatch(/above zero/);
  });

  it('an overloaded bus shows no finite margin or slowest delay in any view', () => {
    const { container } = open(overloaded(fixture()), REF);
    expect(cells('Slowest modelled delay')).toEqual(['No finite delay', 'No finite delay']);
    expect(container.textContent).not.toMatch(/[+−]\d+\.\d+ ms/);
    const delays = within(screen.getByRole('region', { name: 'Delay by receiver' })).getAllByRole('row').find((r) => /Calibrated Airspeed/.test(r.textContent!))!;
    expect(delays.textContent).toMatch(/No limit.*No finite margin.*Failed, overloaded/);
    expect(delays.querySelector('.ok')).toBeNull();
    expect(container.querySelectorAll('.tl-track [data-part="bus"]')).toHaveLength(0);
  });

  it('says when the margin is proven and when it is not configured', () => {
    const { unmount } = open(prioritised(withSignal(fixture(), { endToEndMs: 500 })), REF);
    expect(within(exact()).getAllByText('Verified')).toHaveLength(2);
    unmount();
    open(fixture({ 'RX-1': undefined }), REF);
    expect(cells('Receiver sampling wait')).toEqual(['Not configured', 'Not configured']);
    expect(cells('Reconstruction delay')).toEqual(['0.00 ms', '0.00 ms']);
    // Since #22 the parts of a delay are in the detail of its row.
    press('Details of [Calibrated Airspeed] to RX-1 on CAN-A, R-CAS-F1');
    const link = within(screen.getByRole('region', { name: 'Delay by receiver' })).getAllByRole('link', { name: 'Not configured: set the sampling of RX-1' })[0];
    expect(link.getAttribute('href')).toBe('#/devices/RX-1?receiver=RX-1');
  });

  it('explains its columns without a hover', () => {
    open(fixture(), REF);
    expect(screen.getByText('What these columns mean').tagName).toBe('SUMMARY');
    expect(screen.getByText(/delay coefficient in samples/).closest('details')).toBeTruthy();
    // Since #22 the parts have no column of their own; the margin still does.
    const header = screen.getAllByRole('columnheader', { name: /^Margin/ }).find((h) => h.hasAttribute('aria-describedby'))!;
    expect(document.getElementById(header.getAttribute('aria-describedby')!)!.textContent).toMatch(/end-to-end limit of the signal minus/);
  });

  it('marks bar segments with letters, not colour alone', () => {
    const { container } = open(fixture(), REF);
    const bar = container.querySelector('.tl-track')!;
    expect([...bar.querySelectorAll('[data-part]')].map((x) => x.getAttribute('data-part'))).toEqual(['specified', 'bus', 'receive']);
    expect(bar.querySelector('[data-part="specified"]')!.textContent).toBe('S 20.00');
    expect(screen.getByRole('img', { name: /Current, 50 Hz: 26\.30 ms, estimated/ })).toBeTruthy();
  });
});

describe('links into the timing lab', () => {
  const two = () => fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } });
  it('opens the receiver named, and links on to the frame with the finding', () => {
    open(two(), { ...REF, receiver: 'RX-2', finding: 'latency:R-CAS' });
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] to RX-2' })).toBeTruthy();
    expect(screen.queryByText(/Default selection/)).toBeNull();
    const href = screen.getByRole('link', { name: 'Open frame' }).getAttribute('href')!;
    expect(href).toContain('#/messages/M-CAS?realization=R-CAS&frame=R-CAS-F1');
    expect(href).toContain('receiver=RX-2');
    expect(href).toContain('finding=latency%3AR-CAS');
  });
  it.each<[string, Target, RegExp]>([
    ['frame', { ...REF, frame: 'gone' }, /Frame gone is not in R-CAS/],
    ['receiver', { ...REF, receiver: 'TX' }, /TX does not receive AirData on CAN-A/],
    ['realization', { ...REF, realization: 'gone' }, /Realization gone is not in this project/],
    ['signal', { ...REF, signal: 'gone' }, /Signal gone is not in this project/],
  ])('explains a missing %s and offers valid paths with their margins', (_, target, reason) => {
    open(two(), target);
    expect(screen.getByRole('alert').textContent).toMatch(reason);
    expect(screen.queryByRole('region', { name: 'Exact values' })).toBeNull();
    const choices = within(screen.getByRole('group', { name: 'Paths that can be shown' })).getAllByRole('button');
    expect(choices).toHaveLength(2);
    expect(choices[0].textContent).toMatch(/to RX-2.*over by estimate/);
    fireEvent.click(choices[1]);
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] to RX-1' })).toBeTruthy();
  });
  it('explains a signal with neither a specified delay nor a limit', () => {
    open(withSignal(fixture(), { latencyMs: undefined, endToEndMs: undefined }), REF);
    expect(screen.getByRole('alert').textContent).toMatch(/has no specified delay, so its delay is not worked out/);
  });
  it('labels the default selection', () => {
    open(two());
    expect(screen.getByText(/^Default selection: the first path over its end-to-end limit/)).toBeTruthy();
  });
});

describe('changing data folder', () => {
  beforeEach(() => { vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} })); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it('drops the candidate', async () => {
    vi.resetModules();
    const store = await import('../src/webview/model/store');
    const { Timing: Screen } = await import('../src/webview/screens/Timing');
    const send = (session: number) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'project', reason: 'load', session, revision: `r${session}`, folder: '/same', project: fixture() } })); });
    render(<store.ProjectProvider><Screen target={REF} /></store.ProjectProvider>);
    send(1);
    fireEvent.click(screen.getByRole('tab', { name: 'Rate optimization' }));
    type('Frame rate, Hz', '100');
    press('Preview changes');
    send(2);
    expect((screen.getByLabelText('Frame rate, Hz') as HTMLInputElement).value).toBe('50');
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
  });
});
