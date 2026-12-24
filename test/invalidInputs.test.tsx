import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FrameSettings } from '../src/webview/components/frame/FrameSettings';
import { analogPaths } from '../src/webview/lib/analogDelay';
import { busBounds, responseTime } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { frameRows } from '../src/webview/lib/delivered';
import { editFrame, draftOf, effectOf } from '../src/webview/lib/frameSettings';
import { parseBitRate } from '../src/webview/lib/protocols/read';
import { reportCsv } from '../src/webview/lib/report/reportCsv';
import { buildReport } from '../src/webview/lib/report/reportModel';
import { reportPdf } from '../src/webview/lib/report/reportPdf';
import { methodProblem, samplingMethods, updateSamplingMethod } from '../src/webview/lib/sampling';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { selectPath } from '../src/webview/lib/timingSelection';
import { ProjectProvider } from '../src/webview/model/store';
import type { BusType, Frame, Project, SamplingMethod } from '../src/webview/model/types';
import { Devices } from '../src/webview/screens/Devices';
import { Timing } from '../src/webview/screens/Timing';
import { A, analogProject, B, editReceiver, editSource } from './analogFixture';
import { inputFor } from './reportFixture';
import { CAS, fixture, prioritised, withSignal } from './timingFixture';
import { fromFiles, toFiles } from './present';

/** Issue #110: a number that cannot be right gives no figure and no pass, and is named. */

const PROVEN = 'Every signal with an end-to-end limit is proven to arrive in time';
const OFTEN = 'Every frame is sent often enough for the specified delay of its signals';
const alone = (change: Partial<Frame> = {}): Project => {
  const p = fixture();
  p.realizations.length = 1;
  Object.assign(p.realizations[0].frames[0], change);
  return p;
};
const method = (delay: SamplingMethod['delay'], error: SamplingMethod['error'] = { order: 1, nominal: 1, worst: 1 }): SamplingMethod => ({ id: 'test', label: 'test', summary: 'test', delay, error });
const sampled = (m: SamplingMethod): Project => {
  const p = alone();
  return { ...p, samplingMethods: [m], devices: p.devices.map((d) => (d.id === 'RX-1' ? { ...d, sampling: { method: 'test', rateHz: 200 } } : d)) };
};
const result = (p: Project) => timingPaths(p)[0]?.results[0];
const invalid = (p: Project) => runChecks(p).findings.filter((f) => f.rule === 'invalid-input');
const reasons = (p: Project) => [...new Set(untimed(p).map((x) => x.reason))];
const report = (p: Project) => { const r = buildReport(inputFor(p)); if ('problem' in r) throw new Error(r.problem); return r.report; };

/** Nothing anywhere may call it a pass. */
function expectNoPass(p: Project, why: RegExp) {
  expect(runChecks(p).passing).not.toContain(PROVEN);
  expect(timingPaths(p).flatMap((t) => [t, ...t.results]).some((x) => x.status === 'bounded' || x.status === 'estimated')).toBe(false);
  expect([...reasons(p), ...timingPaths(p).flatMap((t) => t.results.flatMap((r) => r.missing))].join('; ')).toMatch(why);
  expect(runChecks(p).unassessed.some((u) => why.test(u.text))).toBe(true);
  const r = report(p);
  expect(r.tone).not.toBe('good');
  expect(reportCsv(r)).toMatch(why);
}

describe('the cases of the issue', () => {
  it('without jitter, and with a jitter of zero, the delay is as it was', () => {
    for (const p of [alone(), alone({ jitterMs: 0 })]) {
      expect(result(p)).toMatchObject({ status: 'bounded', late: true, worstMs: expect.closeTo(25.27), busMs: { worst: expect.closeTo(0.27) } });
      expect(invalid(p)).toEqual([]);
    }
    expect(result(alone({ jitterMs: 1.5 })).worstMs).toBeCloseTo(26.77);
  });
  it.each([-10, NaN, Infinity])('a jitter of %s gives no figure', (jitterMs) => {
    const p = alone({ jitterMs });
    expectNoPass(p, /Invalid input: the jitter of R-CAS-F1 is .*, and must be zero or more/);
    expect(timingPaths(p)).toEqual([]);
    expect(invalid(p)).toMatchObject([{ level: 'Error', item: 'AirData on CAN-A', record: 'R-CAS', where: 'messages', targets: [{ action: 'Open frame', param: 'M-CAS', target: { realization: 'R-CAS', frame: 'R-CAS-F1' } }] }]);
  });
  it.each([[{ nominal: 0, worst: -1 }, /worst delay factor of the sampling method test is −1/], [{ nominal: -1, worst: 0 }, /nominal delay factor .* is −1/], [{ nominal: NaN, worst: 1 }, /not a number/], [{ nominal: 0, worst: Infinity }, /Infinity/],
    [{ nominal: 1, worst: 0.5 }, /worst delay factor of the sampling method test, 0\.5, is below the nominal one, 1: raise the worst or lower the nominal/]])('delay factors %o are not used', (delay, why) => {
    const p = sampled(method(delay));
    expectNoPass(p, why);
    expect(result(p)).toMatchObject({ status: 'incomplete', worstMs: undefined, nominalMs: undefined, marginMs: undefined, sampling: { methodMs: undefined } });
    expect(invalid(p)).toMatchObject([{ level: 'Error', item: 'Sampling method test', where: 'timing', devices: ['RX-1'], text: expect.stringMatching(why) }]);
  });
  it('delay factors of zero are used', () => {
    expect(result(sampled(method({ nominal: 0, worst: 0 })))).toMatchObject({ status: 'bounded', worstMs: expect.closeTo(25.27) });
  });
  it('a project that holds them still opens, and keeps them until they are corrected', () => {
    const p = { ...sampled(method({ nominal: 0, worst: -1 })), realizations: alone({ jitterMs: -10 }).realizations };
    const back = fromFiles(toFiles(p));
    expect(back.realizations[0].frames[0].jitterMs).toBe(-10);
    expect(back.samplingMethods![0].delay.worst).toBe(-1);
  });
});

describe('the rest of the bus', () => {
  const others = (p: Project) => { p.messages[1].signalIds = [CAS]; p.roles['M-1'] = { TX: 'P', 'RX-1': 'S' }; return p; };
  it.each<[string, Partial<Frame>]>([['jitter', { jitterMs: -10 }], ['rate', { rateHz: -50 }], ['rate', { rateHz: Infinity }], ['payload size', { payloadBytes: -8 }], ['priority', { priority: NaN }]])('a frame with an invalid %s leaves no bound and no estimate on the others', (what, change) => {
    for (const p of [others(prioritised(fixture())), others(fixture())]) {
      Object.assign(p.realizations[0].frames[0], change);
      expect([...busBounds(p, p.buses[0]).values()].every((b) => b.status === 'unknown' && b.invalid && b.reason.includes(`the ${what} of`) && b.reason.includes('R-CAS-F1'))).toBe(true);
      expect(timingPaths(p)).toEqual([]);
      expect(untimed(p).map((x) => x.realization.id)).toContain('R-1');
      expect(runChecks(p).passing).not.toContain(PROVEN);
    }
  });
  it('a negative payload size does not make room in the load', () => {
    const p = fixture();
    p.realizations[0].frames[0].payloadBytes = -1000;
    expect(busLoad(p, p.buses[0])).toMatchObject({ understated: 'R-CAS has a frame with no valid payload size', pct: expect.closeTo(8.45, 1) });
  });
  it('the response-time analysis itself refuses such numbers', () => {
    const f = (id: string, change = {}) => ({ id, priority: id === 'a' ? 1 : 2, sendMs: 1, periodMs: 10, ...change });
    for (const bad of [{ jitterMs: -1 }, { jitterMs: NaN }, { sendMs: -1 }, { periodMs: 0 }, { priority: NaN }]) expect(responseTime([f('a', bad), f('b')], 'b', 0.001)).toMatchObject({ status: 'unknown', invalid: true });
    expect(responseTime([f('a', { jitterMs: 0 }), f('b')], 'b', 0.001).status).toBe('bounded');
  });
});

describe('other inputs with the same hole', () => {
  const bus = (p: Project, change: object): Project => ({ ...p, buses: p.buses.map((b) => ({ ...b, ...change })) });
  it.each([-500_000, Infinity])('a bit rate of %s', (bitRate) => {
    const p = bus(alone(), { bitRate });
    expectNoPass(p, /Invalid input: the bit rate of CAN-A is/);
    expect(runChecks(p).passing).not.toContain('Every bus is under its load limit');
    expect(invalid(p)).toMatchObject([{ where: 'buses', targets: [{ param: 'CAN-A' }] }]);
  });
  it('a load limit that is not a number is not kept to', () => {
    expect(runChecks(bus(alone(), { loadLimitPct: NaN })).passing).not.toContain('Every bus is under its load limit');
  });
  it('a speed below zero is not read as one above it', () => {
    expect(['-500 kbit/s', '−500 kbit/s', 'High, -100 kbit/s'].map(parseBitRate)).toEqual([undefined, undefined, undefined]);
    expect(['100BASE-TX', 'High, 100 kbit/s', '115200'].map(parseBitRate)).toEqual([1e8, 1e5, 115200]);
  });
  it.each<[Partial<BusType>, RegExp]>([[{ overheadBits: -1000 }, /overhead of a frame in the bus type House is −1000 bits/], [{ bitsPerByte: -8 }, /bits for each payload byte in the bus type House is −8/]])('a bus type with %o', (change, why) => {
    const type: BusType = { name: 'House', base: 'shared', settings: [], overheadBits: 40, bitsPerByte: 8, color: '#fff', fill: '#000', ...change };
    const p = { ...bus(alone(), { protocol: 'House', settings: [['Bit rate', '500 kbit/s']] }), busTypes: [type] };
    expect(timingPaths({ ...p, busTypes: [{ ...type, overheadBits: 40, bitsPerByte: 8 }] })).toHaveLength(1);
    expectNoPass(p, why);
    expect(invalid(p)).toMatchObject([{ item: 'Bus type House', where: 'buses' }]);
  });
  it.each([-200, Infinity])('a receiver rate of %s', (rateHz) => {
    const p = alone();
    p.devices.find((d) => d.id === 'RX-1')!.sampling = { method: 'zoh', rateHz };
    expectNoPass(p, /Invalid input: the sample rate of RX-1 is/);
    expect(invalid(p)).toMatchObject([{ where: 'devices', targets: [{ param: 'RX-1' }] }]);
  });
  it('valid numbers pass, so the cases below fail for their number alone', () => {
    expect(runChecks(withSignal(alone(), { latencyMs: 20, endToEndMs: 40 })).passing).toEqual(expect.arrayContaining([PROVEN, OFTEN]));
  });
  it.each([NaN, Infinity, 0, -5])('a specified delay of %s', (latencyMs) => {
    const p = withSignal(alone(), { latencyMs, endToEndMs: 40 });
    expectNoPass(p, /Invalid input: the specified delay of/);
    expect(runChecks(p).passing).not.toContain(OFTEN);
    expect(runChecks(p).findings.filter((f) => f.rule === 'specified-delay')).toEqual([]);
    expect(invalid(p)).toMatchObject([{ where: 'signals', targets: [{ param: CAS }] }]);
    const s = p.signals.find((x) => x.id === CAS)!;
    expect(frameRows(s, p.realizations[0].frames[0]).find((r) => r.key === 'rate')).toMatchObject({ verdict: 'unknown' });
  });
  it.each([NaN, Infinity, 0, -5])('an end-to-end limit of %s', (endToEndMs) => {
    const p = withSignal(alone(), { latencyMs: 20, endToEndMs });
    expectNoPass(p, /Invalid input: the end-to-end limit of/);
    expect(invalid(p)).toMatchObject([{ where: 'signals', targets: [{ param: CAS }] }]);
    expect(timingPaths(p)).toEqual([]);
  });
  it('a frame rate that cannot be right is not often enough for a specified delay', () => {
    for (const rateHz of [-50, 0, NaN, Infinity]) expect(runChecks(alone({ rateHz })).passing).not.toContain(OFTEN);
  });
  it.each<[string, object, RegExp]>([['specified delay', { latencyMs: -5 }, /specified delay of/], ['end-to-end limit', { endToEndMs: -5 }, /end-to-end limit of/]])('an analog channel whose signal has an invalid %s', (_what, change, why) => {
    const base = analogProject();
    const path = (p: Project) => analogPaths(p).find((x) => x.channel.id === A)!;
    const p = { ...base, signals: base.signals.map((s) => (s.id === path(base).signal.id ? { ...s, ...change } : s)) };
    expect(path(p)).toMatchObject({ status: 'incomplete', late: false, marginMs: undefined, slow: undefined });
    expect(path(p).results[0].missing.join()).toMatch(why);
    expect(runChecks(p).passing).not.toContain(PROVEN);
  });
  it.each<[string, (p: Project) => Project, RegExp]>([
    [A, (p) => editSource(p, A, { responseMs: { worst: -1, basis: 'datasheet' } }), /worst response time of/],
    [B, (p) => editSource(p, B, { updateRateHz: -100 }), /update rate of/],
  ])('channel %s whose source cannot be held against the specified delay', (id, change, why) => {
    const before = 'Every analog source is updated often enough for the specified delay of its signal';
    expect(runChecks(analogProject()).passing).toContain(before);
    const p = change(analogProject());
    const path = analogPaths(p).find((x) => x.channel.id === id)!;
    expect(path).toMatchObject({ status: 'incomplete', marginMs: undefined, slow: undefined });
    expect(path.results[0].missing.join()).toMatch(why);
    expect(runChecks(p).passing).not.toContain(before);
  });
  it.each<[SamplingMethod['error'], RegExp]>([[{ order: 1, nominal: -1, worst: 1 }, /nominal error factor/], [{ order: 1, nominal: 1, worst: 0.5 }, /below the nominal/], [{ order: 3 as 1, nominal: 0, worst: 1 }, /error order .* must be 1 or 2/]])('error factors %o give no sampling error, and leave the delay', (error, why) => {
    const p = sampled(method({ nominal: 0, worst: 0 }, error));
    expect(result(p)).toMatchObject({ status: 'bounded', error: undefined, errorGap: { text: expect.stringMatching(why) } });
    expect(invalid(p)).toHaveLength(1);
  });
  it('a frame on FlexRay has no bound of its own, and leaves those of the others', () => {
    const p = bus(fixture(), { protocol: 'FlexRay', bitRate: 10_000_000, settings: [['Bit rate', '10 Mbit/s'], ['Cycle time', '5 ms'], ['Static slots', '60'], ['Static slot length', '50 µs'], ['Payload length', '16 words'], ['Channels', 'A and B']] });
    p.realizations.forEach((r, i) => Object.assign(r.frames[0], { address: `${i + 1}, 0/1, A` }));
    p.realizations.length = 3;
    p.realizations[0].frames[0].jitterMs = -10;
    const [first, ...rest] = busBounds(p, p.buses[0]).values();
    expect(first).toMatchObject({ status: 'unknown', invalid: true });
    expect(rest.map((b) => b.status)).toEqual(['bounded', 'bounded']);
    expect(reasons(p)).toEqual([expect.stringMatching(/the jitter of/)]);
  });
  it.each<[string, (p: Project) => Project, RegExp]>([
    ['conversion time', (p) => editReceiver(p, A, { convertMs: { worst: -50, basis: 'datasheet' } }), /worst conversion time of .* is −50 ms/],
    ['worst below nominal', (p) => editReceiver(p, A, { transferMs: { nominal: 2, worst: 1, basis: 'datasheet' } }), /below the nominal one, 2 ms/],
    ['sample rate', (p) => editReceiver(p, A, { sampleRateHz: Infinity }), /sample rate of/],
    ['channels in the scan', (p) => editReceiver(p, A, { channelsInScan: -4 }), /number of channels sharing the converter/],
  ])('an analog channel with an invalid %s', (what, change, why) => {
    const before = analogPaths(analogProject()).find((x) => x.channel.id === A)!;
    expect(before.status).not.toBe('incomplete');
    const p = change(analogProject());
    expect(analogPaths(p).find((x) => x.channel.id === A)).toMatchObject({ status: 'incomplete', marginMs: undefined });
    if (/conversion|channels/.test(what)) expect(runChecks(p).passing).not.toContain('Every analog converter can keep its schedule');
    expect(invalid(p)).toMatchObject([{ where: 'analog', level: 'Error', text: expect.stringMatching(why), targets: [{ target: { channel: A } }] }]);
    expect(reportCsv(report(p))).toMatch(why);
  });
});

describe('forms', () => {
  afterEach(cleanup);
  const show = (p: Project, ui: React.ReactNode) => render(<ProjectProvider initial={p}>{ui}</ProjectProvider>);
  it('frame settings refuse a jitter that cannot be used, typed or stored, and say what to enter', () => {
    const edit = (p: Project, jitter: string) => editFrame(p, 'R-CAS-F1', { ...draftOf(p.realizations[0].frames[0]), jitter });
    for (const x of ['-10', '−10', 'NaN', 'Infinity', '9'.repeat(400)]) expect(edit(alone(), x).problems.jitter).toMatch(/zero or more\. Leave it blank for none/);
    expect(edit(alone(), '0')).toMatchObject({ problems: {}, project: { realizations: [{ frames: [{ jitterMs: 0 }] }] } });
    const bad = alone({ jitterMs: -10 });
    show(bad, <FrameSettings realization={bad.realizations[0]} frame={bad.realizations[0].frames[0]} />);
    expect(screen.getByLabelText('Jitter, ms').getAttribute('aria-invalid')).toBe('true');
    const effect = effectOf(bad, edit(bad, '1').project, bad.realizations[0], 'R-CAS-F1')!;
    expect(effect.rows[0]).toMatchObject({ before: 'Not known', after: '1.27 ms' });
  });
  it('a method is refused with the field and what it must be', () => {
    const p = fixture();
    expect(methodProblem(p, method({ nominal: 0, worst: -1 }))).toBe('The worst delay factor of the sampling method test is −1, and must be zero or more.');
    expect(methodProblem(p, method({ nominal: 1, worst: 0.5 }))).toMatch(/raise the worst or lower the nominal/);
    expect(methodProblem(p, method({ nominal: 0, worst: 0 }, { order: 1, nominal: 0, worst: 0 }))).toBeUndefined();
  });
  it('a stored method is corrected on Timing, and the LRUs that use it keep it', () => {
    show(sampled(method({ nominal: 0, worst: -1 })), <Timing />);
    fireEvent.click(screen.getByRole('tab', { name: 'Sampling error' }));
    const panel = within(screen.getByRole('heading', { name: 'Sampling methods' }).closest('section')!);
    expect(panel.getByText(/worst delay factor of the sampling method test is −1/)).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'Change test' }));
    expect(panel.getByRole('alert').textContent).toMatch(/must be zero or more/);
    fireEvent.change(panel.getByLabelText('Delay, worst (samples)'), { target: { value: '0' } });
    fireEvent.click(panel.getByRole('button', { name: 'Save' }));
    expect(panel.queryByText(/must be zero or more/)).toBeNull();
    expect(panel.getByRole('button', { name: 'Remove test' }).closest('td')!.textContent).toContain('RX-1');
    const p = updateSamplingMethod(sampled(method({ nominal: 0, worst: -1 })), 'test', { ...method({ nominal: 0, worst: 1 }), label: 'Other name' });
    expect(samplingMethods(p).at(-1)).toMatchObject({ id: 'test', label: 'Other name', delay: { worst: 1 } });
    expect(result(p).status).toBe('bounded');
  });
  it('Timing, Devices and a link to the path say what is invalid', () => {
    const p = alone({ jitterMs: -10 });
    show(p, <Timing />);
    expect(screen.getByText(/^Not timed: .*Invalid input: the jitter of R-CAS-F1 is −10 ms/)).toBeTruthy();
    expect(selectPath(p, timingPaths(p), CAS, { frame: 'R-CAS-F1' })).toMatchObject({ problem: expect.stringMatching(/jitter of R-CAS-F1/) });
    cleanup();
    show(sampled(method({ nominal: 0, worst: -1 })), <Devices param="RX-1" />);
    expect(screen.getByText(/worst delay factor of the sampling method test is −1.*delay to this LRU is incomplete/)).toBeTruthy();
  });
  it('the PDF names it too', () => {
    for (const p of [alone({ jitterMs: -10 }), sampled(method({ nominal: 0, worst: -1 }))]) {
      expect(report(p).headline).not.toMatch(/proven/);
      expect(() => reportPdf(report(p))).not.toThrow();
    }
  });
});
