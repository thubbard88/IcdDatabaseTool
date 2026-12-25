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
    expect(paths[0].specifiedMs! + paths[0].busMs!).toBeCloseTo(21.27, 2);
  });

  it('what-if recomputes from a changed copy', () => {
    const p = sampleProject();
    // Late against its end-to-end limit, which no frame rate changes.
    expect(whatIfFaster(p, timingPaths(p)[0])).toBeUndefined();
    p.signals.find((s) => s.name === '[Calibrated Airspeed]')!.latencyMs = 15;
    const t = timingPaths(p)[0];
    expect(t.slow).toBe(true);
    const w = whatIfFaster(p, t)!;
    expect(w.rateHz).toBe(100);
    expect(w.path.slow).toBe(false);
    expect(w.path.knownDelayMs).toBeCloseTo(15 + 1.27 + 20, 2);
    expect([w.loadBefore, w.loadAfter]).toEqual(['9.8%', '11.2%']);
    // The original is untouched.
    expect(p.realizations[0].frames[0].rateHz).toBe(50);
    expect(withFrameRate(p, p.realizations[0].id, 0, 100).realizations[0].frames[0].rateHz).toBe(100);
  });
});

describe('Timing screen', () => {
  afterEach(cleanup);

  it('shows paths, the breakdown and a rate to try', () => {
    setup();
    expect(screen.getByRole('row', { name: /^Transmission Time/ }).textContent).toContain('0.27 ms');
    fireEvent.click(screen.getByRole('button', { name: 'Transmission Time' }));
    expect(screen.getByText('135 bits / 500000 bit/s = 0.27 ms')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Rate optimization' }));
    expect(screen.getByText('5 of 12 paths over their end-to-end limit')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '[Calibrated Airspeed] to FCC-A' })).toBeTruthy();
    expect(screen.getAllByText('41.27 ms, estimated').length).toBe(2); // current and candidate bars
    expect(screen.getByText('3 of 12 paths incomplete')).toBeTruthy();
    // A faster frame does not shorten a delay that is mostly the publisher's own.
    expect(screen.queryByRole('button', { name: /^Try / })).toBeNull();
    expect(screen.getByText('No faster standard rate brings this path within its end-to-end limit.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Frame rate, Hz'), { target: { value: '100' } });
    expect(screen.getAllByText('41.27 ms, estimated').length).toBe(2);
    expect(screen.getByRole('row', { name: /^Bus load/ }).textContent).toMatch(/9\.83%.*11\.18%/);
  });

  it('selects a path', () => {
    setup();
    fireEvent.click(screen.getByRole('tab', { name: 'Rate optimization' }));
    fireEvent.click(screen.getAllByRole('button', { name: '[Mach]' })[1]);
    expect(screen.getByRole('heading', { name: '[Mach] to EICAS' })).toBeTruthy();
    expect(screen.getAllByText('61.44 ms, estimated')).toHaveLength(2);
  });
});
