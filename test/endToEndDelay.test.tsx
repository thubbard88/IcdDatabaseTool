import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/webview/App';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import { runChecks } from '../src/webview/lib/checks';
import { pendingItems } from '../src/webview/lib/changes';
import { delaySteps, rateStep } from '../src/webview/lib/delayModel';
import { delayRows, isWithin, verdict } from '../src/webview/lib/delayView';
import { receiverDelays, tooSlow } from '../src/webview/lib/endToEndDelay';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { signalRequirements } from '../src/webview/lib/requirements';
import { outcomeTone, timingPaths } from '../src/webview/lib/timing';
import { whatIfFaster } from '../src/webview/lib/timingWhatIf';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project, Signal } from '../src/webview/model/types';
import { readPdf } from './pdfReader';
import { inputFor } from './reportFixture';
import { fixture, overloaded, REF, withSignal } from './timingFixture';

/* What issue #106 asks for: the delay of an LRU is stated, and the end-to-end delay follows from it. */

/** One 500 byte message on RS-422 at 500 kbaud, read at 50 Hz. Nothing else is sent. */
function serial(stopBits = '1', signal: Partial<Signal> = {}, rateHz = 50): Project {
  const base = fixture({ 'RX-1': { method: 'zoh', rateHz: 50 } });
  const p = [['Baud rate', '500000'], ['Stop bits', stopBits]].reduce((q, [label, value]) => setBusSetting(q, 'S-1', label, value), addBus(base, 'S-1', 'RS-422'));
  return {
    ...withSignal(p, { latencyMs: 20, endToEndMs: undefined, ...signal }),
    devices: p.devices.map((d) => ({ ...d, ports: [{ name: 'TX1', bus: 'S-1' }] })),
    realizations: [{ id: 'R-CAS', messageId: 'M-CAS', bus: 'S-1', title: '', frames: [{ id: 'R-CAS-F1', payloadBytes: 500, rateHz }] }],
  };
}
const delay = (p: Project) => receiverDelays(timingPaths(p))[0];
const steps = (p: Project) => Object.fromEntries(delaySteps(delay(p)));

describe('the end-to-end delay is the specified delay, the bus and the receiver', () => {
  it('500 bytes at 500 kbaud take 10 ms with one stop bit and 11 ms with two', () => {
    expect(delay(serial('1')).frameMs).toBeCloseTo(10, 9);
    expect(delay(serial('2')).frameMs).toBeCloseTo(11, 9);
    expect(steps(serial('1'))['Transmission Time']).toBe('500 bytes × 10 bits / 500000 bit/s = 10 ms');
    expect(steps(serial('2'))['Transmission Time']).toBe('500 bytes × 11 bits / 500000 bit/s = 11 ms');
  });
  it('adds the specified delay, the transmission and one period of the receiver', () => {
    for (const [stop, bus] of [['1', 10], ['2', 11]] as const) {
      const r = delay(serial(stop));
      expect(r).toMatchObject({ status: 'bounded', specifiedMs: 20, late: false });
      expect(r.worstMs).toBeCloseTo(20 + bus + 20, 9);
      expect(r.nominalMs).toBeCloseTo(20 + bus + 10, 9);
    }
    expect(delaySteps(delay(serial()))).toEqual([
      ['Specified delay', '20 ms'],
      ['Wait for the bus', '0 ms, nothing else is sent on S-1'],
      ['Transmission Time', '500 bytes × 10 bits / 500000 bit/s = 10 ms'],
      ['Receiver period', '1000 / 50 Hz = 20 ms'],
      ['Reconstruction', '0 ms, Zero-order hold (ZOH)'],
      ['End-to-end delay', '20 + 0 + 10 + 20 + 0 = 50 ms'],
    ]);
  });
  it('does not count the wait for the next transmission again', () => {
    const at = (rateHz: number) => delay(serial('1', { latencyMs: 100 }, rateHz)).worstMs;
    expect(at(10)).toBeCloseTo(130, 9);
    expect(at(50)).toBeCloseTo(130, 9);
  });
});

describe('without an end-to-end limit', () => {
  const p = serial();
  it('there is a delay and its status, and no verdict', () => {
    const t = timingPaths(p)[0];
    expect(t).toMatchObject({ late: false, limitMs: undefined, marginMs: undefined, knownMarginMs: undefined });
    expect(outcomeTone(t)).toBeUndefined();
    const [row] = delayRows(p, receiverDelays([t]));
    expect([verdict(row), isWithin(row), row.delayMs]).toEqual(['N/A, no limit', false, 50]);
  });
  it('no check calls the missing limit a problem, or the signal proven to be in time', () => {
    const r = runChecks(p);
    expect(r.findings.filter((f) => f.rule === 'latency' || f.rule === 'specified-delay')).toEqual([]);
    expect([...r.findings, ...r.unassessed].filter((x) => /end-to-end/.test(x.text))).toEqual([]);
    expect(r.passing).not.toContain('Every signal with an end-to-end limit is proven to arrive in time');
  });
  it('an overloaded bus is still reported', () => {
    const q = withSignal(overloaded(fixture()), { endToEndMs: undefined });
    expect(delay(q).status).toBe('overloaded');
    expect(runChecks(q).findings.some((f) => /No limit can be put on the delay/.test(f.text))).toBe(true);
  });
  it('the report gives the delay and says there is no limit to hold it against', () => {
    const b = buildReport(inputFor(p));
    if ('problem' in b) throw new Error(b.problem);
    expect(b.report.tally).toMatchObject({ paths: 1, over: 0, unlimited: 1, within: 0 });
    expect(b.report.headline).not.toMatch(/within|pass/i);
    const text = readPdf(reportPdf(b.report)).text.replaceAll('\n', ' ');
    expect(text).toContain('Slowest 20 + 10 + 20 + 0 = 50 ms.');
    expect(text).not.toMatch(/undefined|NaN/);
    expect(reportCsv(b.report)).toContain('specified_delay_ms');
  });
});

describe('a limit without a specified delay', () => {
  const p = serial('1', { latencyMs: undefined, endToEndMs: 60 });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  it('is incomplete, with what is known', () => {
    const r = delay(p);
    expect(r).toMatchObject({ status: 'incomplete', worstMs: undefined, marginMs: undefined, late: false });
    expect(r.knownDelayMs).toBeCloseTo(30, 9);
    expect(r.missing).toContain('Specified delay not set');
    expect(runChecks(p).unassessed.some((u) => /specified delay/i.test(u.text))).toBe(true);
    expect(runChecks(p).passing).not.toContain('Every signal with an end-to-end limit is proven to arrive in time');
  });
  it('is late when the known part alone is over the limit', () => {
    expect(delay(withSignal(p, { endToEndMs: 25 }))).toMatchObject({ status: 'incomplete', late: true });
  });
  it('links to where the specified delay is set', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    window.location.hash = '#/timing';
    render(<ProjectProvider initial={p}><Shell /></ProjectProvider>);
    const link = screen.getAllByRole('link', { name: 'Not set: set the specified delay of [Calibrated Airspeed]' })[0];
    expect(link.getAttribute('href')).toMatch(new RegExp(`^#/signals/${REF.signal}`));
  });
  it('a signal with neither is not worked out, only named', () => {
    const none = withSignal(p, { endToEndMs: undefined });
    expect(timingPaths(none)).toEqual([]);
    expect(runChecks(none).findings.filter((f) => f.rule === 'latency')).toEqual([]);
  });
});

describe('a frame has to be sent as often as the specified delay asks', () => {
  it('compares one frame period with it, and a period that just fits is enough', () => {
    expect([tooSlow(20, 50), tooSlow(19.99, 50), tooSlow(20, 49), tooSlow(undefined, 1)]).toEqual([false, true, true, false]);
    // 1000 / 30 is not a round number, and neither is 33.333333333333336.
    expect(tooSlow(1000 / 30, 30)).toBe(false);
  });
  it('is an error with both numbers, whether or not there is an end-to-end limit', () => {
    for (const endToEndMs of [undefined, 500]) {
      const found = runChecks(serial('1', { endToEndMs }, 20)).findings.filter((f) => f.rule === 'specified-delay');
      expect(found).toMatchObject([{ id: `specified-delay:R-CAS-F1/${REF.signal}`, level: 'Error', where: 'messages' }]);
      expect(found[0].text).toContain('A value can wait 50 ms, one period at 20 Hz, before it is sent. That is longer than the specified delay of 20 ms, which needs 50 Hz or faster.');
    }
    expect(runChecks(serial()).passing).toContain('Every frame is sent often enough for the specified delay of its signals');
  });
  it('counts for a signal sent on change too, which waits for its frame', () => {
    expect(runChecks(serial('1', { onChange: true }, 20)).findings.some((f) => f.rule === 'specified-delay')).toBe(true);
  });
  it('is what a faster rate is chosen by', () => {
    const p = serial('1', {}, 20);
    const t = timingPaths(p)[0];
    expect(rateStep(t)[0][1]).toMatch(/longer than the specified delay of 20 ms/);
    expect(whatIfFaster(p, t)).toMatchObject({ rateHz: 50, conflicts: [] });
  });
});

describe('requirements', () => {
  const texts = (p: Project) => Object.fromEntries(signalRequirements(p, REF.signal).map((r) => [r.id, r.text]));
  it('put the specified delay on the publisher, and the end-to-end limit in a requirement of its own', () => {
    const [bare, limited] = [texts(serial()), texts(serial('1', { endToEndMs: 60 }))];
    expect(bare['HLR-0611-060']).toBe('TX shall have each new value of [Calibrated Airspeed] ready to transmit not later than 20 ms after it determines that value.');
    expect(bare['HLR-0611-065']).toBeUndefined();
    expect(limited['HLR-0611-065']).toBe('[Calibrated Airspeed] shall be available to each receiving LRU not later than 60 ms after TX determines its value.');
    expect(Object.keys(limited).filter((id) => !(id in bare))).toEqual(['HLR-0611-065']);
  });
});

describe('the sample', () => {
  afterEach(cleanup);
  it('has limits, results against them, and no change of the limits or the sampling waiting for a commit', () => {
    const p = sampleProject();
    const paths = timingPaths(p);
    expect(paths.some((t) => t.late) && paths.some((t) => t.limitMs !== undefined && !t.late)).toBe(true);
    const labels = pendingItems(p).filter((i) => i.kind !== 'added').flatMap((i) => i.changes.map((c) => `${i.id} ${JSON.stringify(c)}`));
    expect(labels.filter((x) => /endToEndMs|"sampling|sampling\./.test(x))).toEqual([]);
  });
  it('shows the parts and the sum of a path on the Timing screen, with no choice of another mode', () => {
    window.location.hash = '#/timing';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<ProjectProvider initial={serial()}><Shell /></ProjectProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Transmission Time' }));
    expect(screen.getByText('500 bytes × 10 bits / 500000 bit/s = 10 ms')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Bus transfer only' })).toBeNull();
    const table = within(screen.getByRole('region', { name: 'Signal paths' }));
    expect(table.getByRole('button', { name: '[Calibrated Airspeed]' }).closest('tr')!.textContent).toMatch(/20 ms10\.0 ms20\.0 ms50\.0 msNot set—RX-1– N\/A, no limit$/);
    fireEvent.click(screen.getByRole('button', { name: /^No limit/ }));
    expect(screen.getAllByRole('button', { name: /^Details of/ })).toHaveLength(1);
    vi.restoreAllMocks();
  });
});
