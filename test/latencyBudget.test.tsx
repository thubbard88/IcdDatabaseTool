import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import type { DelayPart } from '../src/webview/lib/delayModel';
import { budgetOf, missingInputs } from '../src/webview/lib/latencyBudget';
import { receiverDelays, type ReceiverDelay } from '../src/webview/lib/endToEndDelay';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { navigate, parseHash } from '../src/webview/lib/router';
import { timingPaths } from '../src/webview/lib/timing';
import { refOf } from '../src/webview/lib/timingSelection';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';
import type { Device, Project } from '../src/webview/model/types';
import { inputFor, issueProject } from './reportFixture';
import { fixture, overloaded, REF, withSignal } from './timingFixture';

/* What issue #126 asks for: which term used up the budget, where it comes from and what can be changed. */

const PARTS: Record<DelayPart, string> = { specified: 'Specified delay', access: 'Wait for the bus', frame: 'Transmission Time', receive: 'Receiver sampling wait', method: 'Reconstruction delay' };

/** Airspeed alone on its bus: 135 bits at 500 kbit/s, 0.27 ms. */
const alone = (latencyMs: number | undefined, endToEndMs: number | undefined, receivers?: Record<string, Device['sampling']>): Project => {
  const p = withSignal(fixture(receivers), { latencyMs, endToEndMs });
  return { ...p, realizations: p.realizations.slice(0, 1) };
};

let store: ReturnType<typeof useProject>;
function Probe() { store = useProject(); return null; }
const open = (p: Project) => render(<ProjectProvider initial={p}><Probe /><Shell /></ProjectProvider>);
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const budget = () => within(screen.getByRole('region', { name: 'Latency budget' }));
const cell = (label: string) => budget().getByRole('rowheader', { name: new RegExp(`${label}$`) }).closest('tr')!.querySelector('td')!.textContent;
const follow = (name: string | RegExp, within_: ReturnType<typeof within> = within(document.body)) => {
  const link = within_.getAllByRole('link', { name })[0];
  const to = parseHash(link.getAttribute('href')!);
  fireEvent.click(link);
  return to;
};
const heading = (name: string) => expect(screen.getByRole('heading', { name })).toBeTruthy();

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); act(() => navigate('timing')); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the budget of one path', () => {
  it('adds 6 + 0 + 0.27 + 5 to 11.27 ms, 8.73 ms inside a limit of 20', () => {
    open(alone(6, 20));
    expect(['Specified delay', 'Wait for the bus', 'Transmission Time', 'Receiver sampling wait', 'Reconstruction delay', 'Slowest modelled delay', 'End-to-end limit', 'Margin'].map(cell))
      .toEqual(['6.00 ms', '0.00 ms', '0.27 ms', '5.00 ms', '0.00 ms', '11.27 ms', '20.00 ms', '+8.73 ms']);
    expect(screen.getByText('6 + 0 + 0.27 + 5 + 0 = 11.27 ms')).toBeTruthy();
    expect(document.querySelector('.tl-over')).toBeNull();
  });

  it('is not late exactly at the limit, and draws what is over it on the same axis', () => {
    open(alone(6, 11.27));
    expect(cell('Margin')).toBe('0.0 ms, exactly at the limit');
    expect(document.querySelector('.tl-over')).toBeNull();
    cleanup();
    open(alone(6, 10));
    expect(cell('Margin')).toBe('−1.27 ms, over');
    const strip = document.querySelector<HTMLElement>('.tl-over')!;
    const width = (ms: number) => (ms / (11.27 * 1.12)) * 100;
    expect(parseFloat(strip.style.marginLeft)).toBeCloseTo(width(10), 2);
    expect(parseFloat(strip.style.width)).toBeCloseTo(width(1.27), 2);
    expect(document.querySelector<HTMLElement>('.tl-limit')!.style.left).toBe(strip.style.marginLeft);
  });

  it('opens a term to its equation, numbers, inputs, assumption and links', () => {
    open(alone(6, 20));
    press('Specified delay');
    expect(budget().getByText(/Source processing and the wait in the output buffer .* are both inside it/)).toBeTruthy();
    press('Transmission Time');
    expect(budget().getByText('135 bits / 500000 bit/s = 0.27 ms')).toBeTruthy();
    expect(budget().getByText('Payload').closest('div')!.textContent).toMatch(/8 bytes.*Frame R-CAS-F1 of R-CAS.*Edit the frame/);
    expect(budget().getByRole('link', { name: 'Edit CAN-A' }).getAttribute('href')).toBe('#/buses/CAN-A');
    press('Receiver sampling wait');
    expect(budget().getByText('1000 / 200 Hz = 5 ms')).toBeTruthy();
  });

  it('names what is missing with a link, and never counts it as zero', () => {
    open(alone(undefined, 20, { 'RX-1': undefined }));
    expect(cell('Specified delay')).toBe('Not set');
    expect(cell('Receiver sampling wait')).toBe('Not configured');
    expect(cell('Slowest modelled delay')).toBe('0.27 ms known part');
    const callout = within(screen.getByText('Not complete.').closest('div')!);
    expect(callout.getAllByRole('listitem').map((x) => x.textContent)).toEqual([
      'Specified delay: Not set. Edit [Calibrated Airspeed]', 'Receiver sample rate: Not configured. Edit the sampling of RX-1',
    ]);
    expect(document.querySelector('.tl-open')!.textContent).toBe('+ unknown');
  });

  it('names a sampling method that is gone or wrong, and an overloaded bus is not a missing input', () => {
    const of = (p: Project) => missingInputs(budgetOf(p, receiverDelays(timingPaths(p))[0]));
    expect(of(alone(6, 20, { 'RX-1': { method: 'gone', rateHz: 200 } }))).toMatchObject([{ label: 'Sampling method', edit: { to: 'devices' } }]);
    const wrong = { ...alone(6, 20, { 'RX-1': { method: 'x', rateHz: 200 } }), samplingMethods: [{ id: 'x', label: 'X', summary: '', delay: { nominal: 0, worst: -1 }, error: { order: 1 as const, nominal: 1, worst: 1 } }] };
    expect(of(wrong)).toMatchObject([{ none: 'Invalid input', edit: { to: 'timing', target: { tab: 'sampling' } } }]);
    expect(of(overloaded(fixture()))).toEqual([]);
  });

  it('shows two receivers with different rates apart', () => {
    open(alone(6, 20, { 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } }));
    press('RX-1');
    expect([cell('Receiver sampling wait'), cell('Margin')]).toEqual(['5.00 ms', '+8.73 ms']);
    press('RX-2');
    expect([cell('Receiver sampling wait'), cell('Margin')]).toEqual(['40.00 ms', '−26.27 ms, over']);
  });

  it.each([['every receiver configured', issueProject()], ['one receiver without a rate', sampleProject()]])('shows the figures of the latency report, for every path, with %s', (_, p) => {
    const built = buildReport(inputFor(p));
    if ('problem' in built) throw new Error(built.problem);
    const { rows } = built.report;
    const text = (n: number) => `${n.toFixed(2)} ms`;
    const results = receiverDelays(timingPaths(p));
    expect(results.length).toBeGreaterThan(10);
    const check = (r: ReceiverDelay) => {
      const { realization, frame, signal, receiver } = refOf(r);
      const row = rows.find((x) => x.realizationId === realization && x.frameId === frame && x.signalId === signal && x.receiver === receiver)!;
      act(() => navigate('timing', signal, refOf(r)));
      expect(cell('Slowest modelled delay')).toBe(row.worstMs === undefined ? `${text(row.knownWorstMs!)} known part` : text(row.worstMs));
      for (const [part, label] of Object.entries(PARTS)) {
        const v = row.parts[part as DelayPart];
        expect(cell(label)).toBe('none' in v ? v.none : `${v.atLeast ? 'at least ' : ''}${text(v.worst)}`);
      }
      if (row.limitMs !== undefined) expect(cell('End-to-end limit')).toBe(text(row.limitMs));
      if (row.marginMs) expect(cell('Margin')).toContain(`${row.marginMs < 0 ? '−' : '+'}${text(Math.abs(row.marginMs))}`);
    };
    open(p);
    results.forEach(check);
  });
});

describe('the tabs', () => {
  const two = () => alone(6, 20, { 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } });

  it('keep the path, the receiver, the search and what is being tried', () => {
    open(two());
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'airspeed' } });
    press(/^Show \[Calibrated Airspeed\] to RX-1/);
    tab('Rate optimization');
    fireEvent.change(screen.getByLabelText('Frame rate, Hz'), { target: { value: '100' } });
    for (const name of ['Bus utilization', 'Sampling error', 'Quantization error', 'End-to-end delay']) {
      tab(name);
      heading('[Calibrated Airspeed] to RX-1');
      expect((screen.getByLabelText('Search') as HTMLInputElement).value).toBe('airspeed');
    }
    // The design and the trial are never mixed.
    expect(screen.getByText(/Other rates are being tried\. This tab shows the design as it is/)).toBeTruthy();
    expect(screen.getByRole('img', { name: /Current design: 11\.27 ms/ })).toBeTruthy();
    press('Compare in Rate optimization');
    expect((screen.getByLabelText('Frame rate, Hz') as HTMLInputElement).value).toBe('100');
    expect(screen.getByRole('img', { name: /Current, 50 Hz.*Candidate, 100 Hz/ })).toBeTruthy();
  });

  it('move with the arrow keys', () => {
    open(two());
    fireEvent.keyDown(screen.getByRole('tab', { selected: true }), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Rate optimization', selected: true }));
  });

  it('the bus tab says that it is no end-to-end result', () => {
    open(alone(6, 10));
    tab('Bus utilization');
    heading('Load of CAN-A');
    const panel = within(screen.getByRole('heading', { name: 'Time on the bus only, not the end-to-end delay' }).closest('section')!);
    expect(panel.getByText('Bus part only, no verdict on the end-to-end limit')).toBeTruthy();
    expect(panel.getByRole('row', { name: /^Bus access/ }).textContent).toContain('0.27 ms');
  });

  it('errors are in the unit of the signal, and a frame without a layout is named', () => {
    open(two());
    tab('Sampling error');
    expect(screen.getByText(/An error in the value, in kt\. It is not a delay/)).toBeTruthy();
    tab('Quantization error');
    expect(screen.getByText(/^Not known\. This frame has no bit layout yet/)).toBeTruthy();
    expect(follow('Open the frame')).toMatchObject({ screen: 'messages', param: 'M-CAS', target: { frame: 'R-CAS-F1' } });
    cleanup();
    act(() => navigate('timing', 'ICD-SIG-0611', { signal: 'ICD-SIG-0611', receiver: 'FCC-A' }));
    open(issueProject());
    tab('Quantization error');
    expect(screen.getByText(/at most, half of one step of 0\.0625 kt/).textContent).toMatch(/^±0\.03125 kt/);
  });
});

describe('coming back from an edit', () => {
  it('restores the path, the receiver and the open term, with new figures', () => {
    open(alone(6, 20, { 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } }));
    press('RX-1');
    press('Receiver sampling wait');
    expect(follow('Edit the sampling of RX-1', budget())).toMatchObject({ screen: 'devices', param: 'RX-1' });
    fireEvent.change(screen.getByLabelText('Sample rate, Hz'), { target: { value: '100' } });
    act(() => navigate('timing'));
    heading('[Calibrated Airspeed] to RX-1');
    expect(budget().getByText('1000 / 100 Hz = 10 ms')).toBeTruthy();
    expect(cell('Slowest modelled delay')).toBe('16.27 ms');
    expect(document.activeElement!.textContent).toBe('Edit the sampling of RX-1');
    expect(store.dirty).toBe(true);
  });

  it('a link to another path wins, and the address that was left leads back to what was open', () => {
    const p = alone(6, 20, { 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } });
    const at = { ...REF, receiver: 'RX-2' };
    act(() => navigate('timing', REF.signal, at));
    open(p);
    press('RX-1');
    follow('CAN-A');
    act(() => navigate('timing', REF.signal, at));
    heading('[Calibrated Airspeed] to RX-1');
    act(() => navigate('buses'));
    act(() => navigate('timing', REF.signal, at));
    heading('[Calibrated Airspeed] to RX-2');
  });
});
