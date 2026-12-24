import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { App } from '../src/webview/App';
import { runChecks } from '../src/webview/lib/checks';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { STANDARD_METHODS, addSamplingMethod, methodChoice, receiverSampling, removeSamplingMethod, samplingMethods, setDeviceSampling, valueError } from '../src/webview/lib/sampling';
import { timingPaths } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';

const p = sampleProject();
const fcc = (q: Project) => q.devices.find((d) => d.id === 'FCC-A');
const casOnCan = (q: Project) => receiverDelays(timingPaths(q)).find((r) => r.path.signal.id === 'ICD-SIG-0611' && r.path.bus.name === 'CAN-A' && r.receiver === 'FCC-A')!;

describe('sampling methods', () => {
  it('offers the standard methods and defaults to zero-order hold', () => {
    expect(STANDARD_METHODS.map((m) => m.id)).toEqual(['zoh', 'foh', 'interp', 'predictive-foh', 'nearest']);
    expect(methodChoice(p, fcc(p))).toMatchObject({ source: 'chosen', method: { id: 'zoh' } });
    expect(methodChoice(p, p.devices.find((d) => d.id === 'FCC-B'))).toMatchObject({ source: 'default', method: { id: 'zoh' } });
    // One that no longer exists is flagged, not swapped for the default (#21).
    const gone = setDeviceSampling(p, 'FCC-A', { method: 'gone' });
    expect(methodChoice(gone, fcc(gone))).toEqual({ source: 'missing', id: 'gone', method: undefined });
  });

  it('with no rate set, the result is incomplete and only the known part is given', () => {
    const t = timingPaths(setDeviceSampling(p, 'FCC-A', { rateHz: null })).find((x) => x.signal.id === 'ICD-SIG-0611' && x.bus.name === 'CAN-A')!;
    expect(t).toMatchObject({ status: 'incomplete' });
    expect(t.marginMs).toBeUndefined();
    expect(t.governing!.sampling.sampleMs).toBeUndefined();
    expect(t.knownMarginMs).toBeCloseTo(t.limitMs! - t.specifiedMs! - t.busMs!, 9);
  });

  it('quantization delay is half a sample nominal and a whole sample worst case', () => {
    const q = setDeviceSampling(p, 'FCC-A', { rateHz: 100 });
    const r = receiverSampling(q, fcc(q), 20);
    expect(r.sampleMs).toEqual({ nominal: 5, worst: 10 });
    expect(r.methodMs).toEqual({ nominal: 0, worst: 0 });
    expect(r.spacingMs).toEqual({ nominal: 20, worst: 30 });
    // A slow LRU sets the average.
    const slow = setDeviceSampling(p, 'FCC-A', { rateHz: 10 });
    expect(receiverSampling(slow, fcc(slow), 20).spacingMs).toEqual({ nominal: 100, worst: 120 });
  });

  it('first-order hold and interpolation add one sample of delay, 20 ms on average and 20 + 10 at worst; predictive adds none', () => {
    const at = (method: string) => { const q = setDeviceSampling(p, 'FCC-A', { method, rateHz: 100 }); return receiverSampling(q, fcc(q), 20).methodMs; };
    expect(at('foh')).toEqual({ nominal: 20, worst: 30 });
    expect(at('interp')).toEqual({ nominal: 20, worst: 30 });
    expect(at('predictive-foh')).toEqual({ nominal: 0, worst: 0 });
    expect(at('nearest')).toEqual({ nominal: 5, worst: 15 });
  });

  it('adds up the end-to-end delay, nominal and worst case', () => {
    const q = setDeviceSampling(p, 'FCC-A', { method: 'foh', rateHz: 100 });
    const r = casOnCan(q);
    const t = r.path;
    expect(t.specifiedMs).toBe(20);
    expect(r.nominalMs).toBeCloseTo(20 + t.frameMs + 5 + 20, 9);
    expect(r.worstMs).toBeCloseTo(20 + t.busMs! + 10 + 30, 9);
    expect(r.marginMs).toBeCloseTo(t.limitMs! - r.worstMs!, 9);
    expect(r.nominalMs).toBeLessThan(r.worstMs!);
    // FCC-B has no rate, so the path stays open although FCC-A is known and governs.
    expect(t).toMatchObject({ status: 'incomplete', late: true, governing: { receiver: 'FCC-A' } });
    expect(t.marginMs).toBeUndefined();
    const both = timingPaths(setDeviceSampling(q, 'FCC-B', { rateHz: 100 })).find((x) => x.frame.id === t.frame.id && x.signal.id === t.signal.id)!;
    expect(both.marginMs).toBeCloseTo(r.marginMs!, 9);
    expect(runChecks(q).findings.length).toBeGreaterThanOrEqual(runChecks(p).findings.length);
  });

  it('value error follows the method: slope for a hold, curvature for linear methods', () => {
    const cas = p.signals.find((s) => s.id === 'ICD-SIG-0611')!; // 0 to 512 kt, 10 Hz bandwidth, 10 kt/s
    const w = 2 * Math.PI * 10 * 0.02;
    const A = 10 / (2 * Math.PI * 10); // amplitude of the 10 Hz sine whose slope peaks at 10 kt/s
    const zoh = valueError(STANDARD_METHODS[0], cas, 20)!;
    expect(zoh.worst).toBeCloseTo(0.2, 9);
    expect(zoh.nominal).toBeCloseTo(zoh.worst / 2, 6);
    const foh = valueError(STANDARD_METHODS[1], cas, 20)!;
    expect(foh.worst).toBeCloseTo((w * w / 8) * A, 9);
    expect(foh.worst).toBeLessThan(zoh.worst);
    expect(foh.worstPct).toBeCloseTo((foh.worst / 512) * 100, 6);
    // Never more than the whole range, and unknown without a fastest change.
    expect(valueError(STANDARD_METHODS[0], cas, 100_000)!.worst).toBe(512);
    for (const maxRate of [undefined, 0, -1, NaN]) for (const m of STANDARD_METHODS) expect(valueError(m, { ...cas, maxRate }, 20)).toBeUndefined();
    // Where the range is too small for a swing at that rate, the range decides how sharply it bends. A hold stays simple.
    const small = { ...cas, max: 0.1 };
    expect(valueError(STANDARD_METHODS[1], small, 2)!.worst).toBeCloseTo(((2 * Math.PI * 10 * 0.002) ** 2 / 8) * 0.05, 12);
    expect(valueError(STANDARD_METHODS[0], small, 2)!.worst).toBeCloseTo(0.02, 12);
  });

  it('no sampled sine is ever further off than the largest error', () => {
    const D = 0.02;
    for (const f of [0.5, 2, 5, 10]) for (const range of [0.05, 512]) {
      const s = { ...p.signals.find((x) => x.id === 'ICD-SIG-0611')!, bandwidthHz: f, max: range };
      const A = Math.min(range / 2, 10 / (2 * Math.PI * f));
      const x = (t: number) => A * Math.sin(2 * Math.PI * f * t);
      let [hold, line] = [0, 0];
      for (let phase = 0; phase < 1 / f; phase += 1 / f / 50) for (let u = 0; u <= 1; u += 0.05) {
        hold = Math.max(hold, Math.abs(x(phase + u * D) - x(phase)));
        line = Math.max(line, Math.abs(x(phase + u * D) - (x(phase) * (1 - u) + x(phase + D) * u)));
      }
      expect(hold).toBeLessThanOrEqual(valueError(STANDARD_METHODS[0], s, 20)!.worst + 1e-12);
      expect(line).toBeLessThanOrEqual(valueError(STANDARD_METHODS[2], s, 20)!.worst + 1e-12);
    }
  });

  it('a project can add its own method, use it, store it and remove it', () => {
    let q = addSamplingMethod(p, { label: 'Boxcar average', summary: 'Mean of the last two samples.', delay: { nominal: 0.5, worst: 0.5 }, error: { order: 1, nominal: 0.25, worst: 0.5 } });
    expect(samplingMethods(q).at(-1)).toMatchObject({ id: 'boxcar-average', custom: true });
    expect(addSamplingMethod(q, { label: 'boxcar average', summary: '', delay: { nominal: 0, worst: 0 }, error: { order: 1, nominal: 0, worst: 0 } })).toBe(q);
    expect(addSamplingMethod(q, { label: 'ZOH', summary: '', delay: { nominal: 2, worst: 1 }, error: { order: 1, nominal: 0, worst: 0 } })).toBe(q);
    q = setDeviceSampling(q, 'FCC-A', { method: 'boxcar-average', rateHz: 50 });
    expect(casOnCan(q).sampling.methodMs).toEqual({ nominal: 10, worst: 20 });
    const back = named(fromFiles(JSON.parse(JSON.stringify(toFiles(q)))));
    expect(back.samplingMethods).toEqual(q.samplingMethods);
    expect(fcc(back)!.sampling).toEqual({ method: 'boxcar-average', rateHz: 50 });
    q = removeSamplingMethod(q, 'boxcar-average');
    expect(fcc(q)!.sampling).toEqual({ method: 'zoh', rateHz: 50 });
  });

  it('a data folder written before sampling methods existed still loads', () => {
    const files = toFiles(p);
    expect(JSON.parse(files['project.json']).samplingMethods).toBeUndefined();
    expect(() => fromFiles(files)).not.toThrow();
  });
});

describe('sampling on screen', () => {
  it('sets an LRU\'s method and rate on Devices, and Timing shows nominal, worst case and the equations', () => {
    window.location.hash = '#/devices/FCC-B';
    render(<App />);
    expect(screen.getByText(/Sample rate not configured\. Until it is set, delay to this LRU is incomplete/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sampling method'), { target: { value: 'foh' } });
    fireEvent.change(screen.getByLabelText('Sample rate, Hz'), { target: { value: '100' } });
    expect(screen.getByText(/waits 5\.0 ms nominally and 10\.0 ms at slowest/)).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Timing' }));
    const panel = screen.getByRole('heading', { name: 'End-to-end delay by receiver' }).closest('section')!;
    // The figures are in the row's detail since #22.
    fireEvent.click(within(panel).getByRole('button', { name: /^Details of \[Calibrated Airspeed\] to FCC-A on CAN-A/ }));
    fireEvent.click(within(panel).getByRole('button', { name: /^Details of \[Calibrated Airspeed\] to FCC-B on CAN-A/ }));
    const row = within(panel).getAllByRole('row').find((r) => /Slowest modelled delay/.test(r.textContent!) && /Received byFCC-B/.test(r.textContent!))!;
    expect(row.textContent).toContain('First-order hold (FOH)');
    expect(row.textContent).toContain('100 Hz');
    expect(row.textContent).toContain('5.0 ms / 10.0 ms');
    expect(row.textContent).toContain('20.0 ms / 20.0 ms');
    expect(row.textContent).toMatch(/over/);
    const how = screen.getByRole('heading', { name: 'How it is computed' }).closest('section')!;
    expect(how.textContent).toMatch(/Assumptions\. Publisher and receiver clocks are not synchronised/);
    expect(how.querySelectorAll('.katex').length).toBeGreaterThan(5);
  });

  it('adds a project method from the Timing screen and offers it on Devices', () => {
    window.location.hash = '#/timing';
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: 'Sampling error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add method' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Give the method a name/);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Boxcar average' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Added by this project')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('link', { name: 'Devices' })[0]);
    fireEvent.click(screen.getByRole('link', { name: 'FCC-A' }));
    expect(within(screen.getByLabelText('Sampling method')).getByRole('option', { name: 'Boxcar average' })).toBeTruthy();
  });

  it('the signal page shows its end-to-end delay to each receiver', () => {
    window.location.hash = '#/signals/ICD-SIG-0611';
    render(<App />);
    const panel = screen.getByRole('heading', { name: 'End-to-end delay' }).closest('section')!;
    expect(within(panel).getAllByRole('row').length).toBeGreaterThan(2);
    expect(within(panel).getByRole('columnheader', { name: 'Largest value error' })).toBeTruthy();
  });
});
