import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import { busCycleMs, timingPaths } from '../src/webview/lib/timing';
import { whatIfFaster, withFrameRate } from '../src/webview/lib/timingWhatIf';
import { Timing } from '../src/webview/screens/Timing';

const setup = (param?: string) => render(<ProjectProvider><Timing param={param} /></ProjectProvider>);

describe('timing lib on the sample', () => {
  it('matches the design numbers', () => {
    const p = sampleProject();
    const paths = timingPaths(p);
    expect(paths).toHaveLength(10);
    expect(busCycleMs(p, p.buses.find((b) => b.name === 'CAN-A')!)).toBeCloseTo(1.27, 2);
    expect(busCycleMs(p, p.buses.find((b) => b.name === 'A429-TX3')!)).toBeCloseTo(1.44, 2);
    expect(paths[0].waitMs + paths[0].busMs).toBeCloseTo(21.27, 2);
  });

  it('what-if recomputes from a changed copy', () => {
    const p = sampleProject();
    const w = whatIfFaster(p, timingPaths(p)[0])!;
    expect(w.rateHz).toBe(100);
    expect(w.totalMs).toBeCloseTo(11.27, 2);
    expect(w.leftMs).toBeCloseTo(8.73, 2);
    expect([w.loadBefore, w.loadAfter]).toEqual(['9.8%', '11.2%']);
    // The original is untouched.
    expect(p.realizations[0].frames[0].rateHz).toBe(50);
    expect(withFrameRate(p, p.realizations[0].id, 0, 100).realizations[0].frames[0].rateHz).toBe(100);
  });
});

describe('Timing screen', () => {
  afterEach(cleanup);

  it('shows paths, the breakdown and the what-if', () => {
    setup();
    expect(screen.getByText('7 of 10 paths over their limit')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] to FCC-A' })).toBeTruthy();
    expect(screen.getByText('21.3 ms, over limit')).toBeTruthy();
    expect(screen.getByText('Frame on the wire, 135 bits')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'If AirData_Status ran at 100 Hz' })).toBeTruthy();
    expect(screen.getByText('9.8% to 11.2%')).toBeTruthy();
  });

  it('toggles bus transfer only', () => {
    setup();
    const chip = screen.getByRole('button', { name: 'Bus transfer only' });
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('not counted')).toHaveLength(20); // wait to send and sampling, on 10 paths
    expect(screen.getByText('10 of 10 paths within their limit by estimate only')).toBeTruthy();
  });

  it('selects a path', () => {
    setup();
    fireEvent.click(screen.getAllByRole('button', { name: '[Mach]' })[1]);
    expect(screen.getByRole('heading', { name: '[Mach] to EICAS' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'If label 205 of AirData_Status ran at 50 Hz' })).toBeTruthy();
  });
});
