import { describe, expect, it } from 'vitest';
import { runChecks } from '../src/webview/lib/checks';
import { delaySteps, errorBasis, errorSteps, errorText, rateStep } from '../src/webview/lib/delayModel';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { busCycleMs, marginText, outcomeTone, timingPaths } from '../src/webview/lib/timing';
import type { Project } from '../src/webview/model/types';
import { CAS, fixture, overloaded, prioritised, REF, withSignal } from './timingFixture';

const path = (p: Project) => timingPaths(p).find((t) => t.signal.id === CAS)!;
const at = (p: Project, receiver = 'RX-1') => path(p).results.find((r) => r.receiver === receiver)!;
const step = (steps: [string, string][], label: string) => steps.find(([l]) => l === label)?.[1];

describe('#21 fixture 1: 100 Hz zero-order hold receiver', () => {
  const r = at(fixture({ 'RX-1': { method: 'zoh', rateHz: 100 } }));
  it('gives the nominal and slowest delay and the margin', () => {
    expect(r.frameMs).toBeCloseTo(0.27, 9);
    expect(r.busMs!.worst).toBeCloseTo(1.3, 9);
    expect(r.accessMs!.worst).toBeCloseTo(1.03, 9);
    expect(r.nominalMs).toBeCloseTo(20 + 0.27 + 5, 9);
    expect(r.worstMs).toBeCloseTo(31.3, 9);
    expect(r.marginMs).toBeCloseTo(-11.3, 9);
    expect(r).toMatchObject({ status: 'estimated', late: true });
  });
  it('works the delay and the margin through with their own numbers', () => {
    expect(delaySteps(r)).toEqual([
      ['Specified delay', '20 ms'],
      ['Wait for the bus', '1.03 ms for other frames, by estimate'],
      ['Transmission Time', '135 bits / 500000 bit/s = 0.27 ms'],
      ['Receiver period', '1000 / 100 Hz = 10 ms'],
      ['Reconstruction', '0 ms, Zero-order hold (ZOH)'],
      ['End-to-end delay', '20 + 1.03 + 0.27 + 10 + 0 = 31.3 ms, by estimate'],
      ['End-to-end limit', '20 ms'],
      ['Margin', '20 − 31.3 = −11.30 ms'],
    ]);
    expect(rateStep(r.path)[0][1]).toBe('Sent every 20 ms, 1000 / 50 Hz. That fits in the specified delay of 20 ms');
  });
});

describe('#21 fixture 2: reconstruction delay and the limiting receiver', () => {
  it('linear interpolation adds one sample, at worst a frame period and a receiver period', () => {
    const r = at(fixture({ 'RX-1': { method: 'interp', rateHz: 100 } }));
    expect(r.sampling.methodMs).toEqual({ nominal: 20, worst: 30 });
    expect(r.worstMs).toBeCloseTo(61.3, 9);
    expect(r.marginMs).toBeCloseTo(-41.3, 9);
    expect(step(delaySteps(r), 'Reconstruction')).toBe('1 × (20 + 10) = 30 ms, Linear interpolation (interp)');
  });
  it('names the slowest receiver and never adds the largest parts of different receivers', () => {
    // RX-1 has the largest reconstruction delay, RX-2 the largest wait.
    const t = path(fixture({ 'RX-1': { method: 'interp', rateHz: 100 }, 'RX-2': { method: 'zoh', rateHz: 20 } }));
    const [one, two] = t.results;
    expect(one.worstMs).toBeCloseTo(61.3, 9);
    expect(two.worstMs).toBeCloseTo(71.3, 9);
    expect(t.governing!.receiver).toBe('RX-2');
    expect(t.marginMs).toBeCloseTo(-51.3, 9);
  });
});

describe('#21 fixture 3: value error', () => {
  const p = withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 100 } }), { min: 0, max: 512, bandwidthHz: 10, maxRate: 10 });
  it('#105: follows how fast the airspeed can change, not its whole range, and shows the substitution', () => {
    const { error } = at(p);
    expect(error!.nominal).toBeCloseTo(0.15, 9);
    expect(error!.worst).toBeCloseTo(0.3, 9);
    expect(error!.worstPct).toBeCloseTo((0.3 / 512) * 100, 9);
    expect(step(errorSteps(at(p)), 'Fastest change S')).toBe('10 kt/s');
    expect(step(errorSteps(at(p)), 'Average value error')).toBe('0.5 × 10 × 0.03 = 0.15 kt, 0.0293% of its range');
    expect(step(errorSteps(at(p)), 'Largest value error')).toBe('1 × 10 × 0.03 = 0.3 kt, 0.05859% of its range');
    expect(errorText(errorBasis(at(p))!)).toBe('Between two samples up to 30 ms apart, [Calibrated Airspeed] can move by up to 0.3 kt at 10 kt/s. With Zero-order hold (ZOH), the value used is off by up to 0.3 kt, and by 0.15 kt on average while it changes that fast.');
  });
  it('works a line through the samples from the sharpest bend', () => {
    const r = at(withSignal(fixture({ 'RX-1': { method: 'interp', rateHz: 100 } }), { min: 0, max: 512, bandwidthHz: 10, maxRate: 10 }));
    expect(step(errorSteps(r), 'Sharpest bend b')).toBe('2π × f × S = 2π × 10 × 10 = 628.3 kt/s in a second');
    expect(step(errorSteps(r), 'Largest value error')).toBe('0.125 × 628.3 × 0.03² = 0.07069 kt, 0.01381% of its range');
  });
  it('bus contention changes the margin and leaves the error alone', () => {
    const extra = { id: 'R-X', messageId: 'M-1', bus: 'CAN-A', title: '', frames: [{ id: 'R-X-F1', payloadBytes: 8, rateHz: 10 }] };
    const busy = at({ ...p, realizations: [...p.realizations, extra] });
    expect(busy.marginMs).toBeLessThan(at(p).marginMs!);
    expect(busy.error).toEqual(at(p).error);
  });
});

describe('#21 fixture 4: missing and extreme inputs', () => {
  it('an unset rate is incomplete, not zero, and gives no pass', () => {
    const roomy = at(withSignal(fixture({ 'RX-1': undefined }), { endToEndMs: 500 }));
    expect(roomy).toMatchObject({ status: 'incomplete', late: false });
    expect(roomy.marginMs).toBeUndefined();
    expect(roomy.worstMs).toBeUndefined();
    expect(roomy.knownMs!.worst).toBeCloseTo(21.3, 9);
    expect(roomy.errorProvisional).toBe(true);
    expect(marginText(roomy)).toBe('Incomplete');
    expect(outcomeTone(roomy)).toBe('warn');
  });
  it('a known part already over the limit is late, whatever is missing', () => {
    const r = at(fixture({ 'RX-1': undefined }));
    expect(r).toMatchObject({ status: 'incomplete', late: true });
    expect(marginText(r)).toBe('At least 1.3 ms over, by estimate');
    // Interpolation adds at least one frame period, even before the rate is known.
    expect(at(fixture({ 'RX-1': { method: 'interp' } })).knownMs!.worst).toBeCloseTo(41.3, 9);
  });
  it('an unknown method is flagged and takes the error with it', () => {
    const r = at(fixture({ 'RX-1': { method: 'gone', rateHz: 100 } }));
    expect(r.status).toBe('incomplete');
    expect(r.missing).toEqual(['RX-1 uses sampling method "gone", which no longer exists']);
    expect(r.error).toBeUndefined();
    expect(r.errorGap!.text).toMatch(/no longer exists/);
  });
  it('setting only the rate leaves the method as the labelled default', () => {
    const p = setDeviceSampling(fixture({ 'RX-1': undefined }), 'RX-1', { rateHz: 100 });
    expect(at(p).sampling.choice.source).toBe('default');
    expect(step(delaySteps(at(p)), 'Reconstruction')).toBe('0 ms, Zero-order hold (ZOH), the default');
    expect(setDeviceSampling(p, 'RX-1', { rateHz: null }).devices.find((d) => d.id === 'RX-1')!.sampling).toBeUndefined();
  });
  it('no fastest change takes away the error only, and says where to set it', () => {
    const none = at(withSignal(fixture(), { maxRate: undefined }));
    expect(none.error).toBeUndefined();
    expect(none.errorGap).toEqual({ text: 'Set how fast [Calibrated Airspeed] can change to see this', needs: 'maxRate' });
    expect(none).toMatchObject({ status: 'estimated', missing: [] });
    expect(none.worstMs).toBe(at(fixture()).worstMs);
    // It is no finding either.
    const [without, given] = [withSignal(fixture(), { maxRate: undefined }), fixture()].map((p) => runChecks(p));
    expect([without.findings, without.unassessed]).toEqual([given.findings, given.unassessed]);
  });
  it('a hold needs neither bandwidth nor range, and a line needs the bandwidth', () => {
    const bare = { bandwidthHz: undefined, min: undefined, max: undefined, maxRate: 10 };
    const hold = at(withSignal(fixture(), bare));
    expect(hold.error!.worst).toBeCloseTo(0.25, 9);
    expect(hold.error!.worstPct).toBeUndefined();
    expect(step(errorSteps(hold), 'Largest value error')).toBe('1 × 10 × 0.025 = 0.25 kt');
    expect(at(withSignal(fixture({ 'RX-1': { method: 'interp', rateHz: 100 } }), bare)).errorGap).toEqual({ text: 'Set the bandwidth of [Calibrated Airspeed] to see this', needs: 'bandwidthHz' });
  });
  it('a line follows a signal that never bends, and a large error is capped and says so', () => {
    expect(at(withSignal(fixture({ 'RX-1': { method: 'interp', rateHz: 100 } }), { bandwidthHz: 0, min: undefined })).error).toMatchObject({ nominal: 0, worst: 0, worstCapped: false });
    const wild = at(withSignal(fixture(), { maxRate: 100_000 }));
    expect(wild.error).toMatchObject({ worst: 512, worstPct: 100, worstCapped: true });
    expect(step(errorSteps(wild), 'Largest value error')).toBe('1 × 100000 × 0.025 = 2500 kt, but no more than its range, 512 kt');
    expect(errorText(errorBasis(wild)!)).toContain('can move by up to 512 kt, its whole range, at 100000 kt/s');
  });
  it('exactly at the limit is zero, not late', () => {
    const r = at(withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 100 } }), { endToEndMs: 31.3 }));
    expect(r.marginMs).toBe(0);
    expect(r.late).toBe(false);
    expect(marginText(r)).toBe('0.0 ms, exactly at the limit by estimate');
  });
  it('overload has no slowest delay and no margin', () => {
    const r = at(overloaded(fixture()));
    expect(r).toMatchObject({ status: 'overloaded', late: true });
    for (const x of [r.worstMs, r.nominalMs, r.marginMs, r.knownMarginMs, r.knownMs, r.busMs, r.path.busMs, r.path.marginMs, r.knownDelayMs]) expect(x).toBeUndefined();
    expect(step(delaySteps(r), 'End-to-end delay')).toBe('No finite delay');
  });
  it('uses the priority bound where there is one, not the one-pass estimate', () => {
    // Two higher-priority frames that recur while airspeed waits, so one pass is not enough.
    const p = prioritised(fixture());
    const fast = { ...p, realizations: p.realizations.map((r) => (['R-4', 'R-5'].includes(r.id) ? { ...r, frames: r.frames.map((f) => ({ ...f, rateHz: 1000 })) } : r)) };
    const r = at(fast);
    expect(r).toMatchObject({ status: 'bounded', byEstimate: false });
    expect(r.busMs!.worst).toBeGreaterThan(busCycleMs(fast, fast.buses[0]) + 0.05);
  });
  it('a positive margin is a pass only when bounded', () => {
    const roomy = withSignal(fixture(), { endToEndMs: 500 });
    expect(marginText(at(roomy))).toMatch(/^\+.* ms, by estimate$/);
    expect(outcomeTone(at(roomy))).toBe('warn');
    expect(marginText(at(prioritised(roomy)))).toMatch(/^\+[\d.]+ ms$/);
    expect(outcomeTone(at(prioritised(roomy)))).toBe('ok');
  });
});

describe('checks', () => {
  const RULE = 'Every signal with an end-to-end limit is proven to arrive in time';
  it('lists only the receivers that are late', () => {
    const p = withSignal(fixture({ 'RX-1': { method: 'zoh', rateHz: 200 }, 'RX-2': { method: 'zoh', rateHz: 25 } }), { endToEndMs: 30 });
    const f = runChecks(p).findings.find((x) => x.rule === 'latency')!;
    expect(f.id).toBe('latency:R-CAS');
    expect(f.targets.map((t) => t.target)).toEqual([{ ...REF, receiver: 'RX-2' }]);
    expect(f.devices).toEqual(['RX-2']);
  });
  it('an incomplete result is not assessed, with a way to the LRU', () => {
    const report = runChecks(withSignal(prioritised(fixture({ 'RX-1': undefined })), { endToEndMs: 500 }));
    expect(report.unassessed.find((u) => u.where === 'devices')).toMatchObject({ item: 'RX-1', param: 'RX-1', text: expect.stringMatching(/not configured.*incomplete/) });
    expect(report.passing).not.toContain(RULE);
    expect(report.findings.some((f) => f.rule === 'latency')).toBe(false);
  });
  it('passes only when every result is bounded and in time', () => {
    const p = withSignal(fixture(), { endToEndMs: 500 });
    expect(runChecks(p).passing).not.toContain(RULE);
    expect(runChecks(prioritised(p)).passing).toContain(RULE);
  });
  it('a bus with no bit rate is said to be unchecked, not passed over', () => {
    const p = fixture();
    const report = runChecks({ ...p, buses: p.buses.map((b) => ({ ...b, bitRate: undefined })) });
    expect(report.unassessed.some((u) => /CAN-A has no bit rate, so the delay of \[Calibrated Airspeed\] is not checked/.test(u.text))).toBe(true);
  });
});
