import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { busCycleMs, signedMs, timingPaths } from '../src/webview/lib/timing';

const p = sampleProject();
const paths = timingPaths(p);
const CAS = '[Calibrated Airspeed]';

describe('timingPaths', () => {
  it('has 10 signal paths', () => {
    expect(paths).toHaveLength(10);
    expect(paths.filter((x) => x.bus.name === 'CAN-A')).toHaveLength(6);
    expect(paths.filter((x) => x.bus.name === 'A429-TX3')).toHaveLength(4);
  });
  it('bus time is 1.27 ms on CAN-A and 1.44 ms on A429-TX3', () => {
    expect(busCycleMs(p, p.buses[0])).toBeCloseTo(1.27, 5);
    expect(busCycleMs(p, p.buses[1])).toBeCloseTo(1.44, 5);
    expect(paths.find((x) => x.bus.name === 'CAN-A')!.busMs!.toFixed(2)).toBe('1.27');
    expect(paths.find((x) => x.bus.name === 'A429-TX3')!.busMs!.toFixed(2)).toBe('1.44');
  });
  it('[Calibrated Airspeed] on CAN-A: 41.3 ms against 40 ms, margin -1.3', () => {
    const x = paths.find((q) => q.signal.name === CAS && q.bus.name === 'CAN-A')!;
    expect(x).toMatchObject({ periodMs: 20, specifiedMs: 20, limitMs: 40, slow: false });
    // The specified delay, the bus, and one period of FCC-A at 50 Hz.
    expect(x.knownDelayMs).toBeCloseTo(20 + 1.27 + 20, 5);
    // Late on the known part alone. The sampling of FCC-B is not configured, so there is no full margin (#21).
    expect(x).toMatchObject({ status: 'incomplete', late: true });
    expect(x.marginMs).toBeUndefined();
    expect(x.knownMarginMs).toBeCloseTo(-1.27, 5);
    expect(signedMs(x.knownMarginMs!)).toBe('−1.3 ms');
    expect(x.receivers).toEqual(['FCC-A', 'FCC-B']);
    expect(x.frameBits).toBe(135);
    expect(x.frameMs).toBeCloseTo(0.27, 5);
  });
  it('A429 paths use per-label rates', () => {
    const x = paths.filter((q) => q.bus.name === 'A429-TX3').map((q) => [q.signal.name, q.periodMs]);
    expect(x).toEqual([[CAS, 20], ['[Baro Altitude]', 20], ['[Mach]', 40], ['[Static Air Temp]', 200]]);
    expect(paths.find((q) => q.bus.name === 'A429-TX3')!.receivers).toEqual(['EICAS']);
  });
  it('sorted by tightest limit within a realization', () => {
    const can = paths.filter((x) => x.bus.name === 'CAN-A').map((x) => x.limitMs!);
    expect(can).toEqual([...can].sort((a, b) => a - b));
  });
  it('excludes examples and signals with neither a specified delay nor a limit', () => {
    expect(paths.some((x) => x.realization.example)).toBe(false);
    const q = sampleProject();
    q.signals.find((s) => s.name === CAS)!.latencyMs = undefined;
    expect(timingPaths(q)).toHaveLength(10);
    q.signals.find((s) => s.name === CAS)!.endToEndMs = undefined;
    expect(timingPaths(q)).toHaveLength(8);
  });
  it('buses without a bit rate and unknown signals are skipped', () => {
    const q = sampleProject();
    q.buses[0].bitRate = undefined;
    expect(timingPaths(q).every((x) => x.bus.name !== 'CAN-A')).toBe(true);
    expect(busCycleMs(q, q.buses[0])).toBe(0);
    const r = sampleProject();
    r.signals = [];
    expect(timingPaths(r)).toEqual([]);
  });
  it('empty project', () => {
    const q = { ...sampleProject(), realizations: [] };
    expect(timingPaths(q)).toEqual([]);
  });
  it('frame signalIds take priority over layout', () => {
    const q = sampleProject();
    q.realizations[0].frames[0].signalIds = ['ICD-SIG-0611'];
    expect(timingPaths(q).filter((x) => x.bus.name === 'CAN-A')).toHaveLength(1);
  });
});

describe('signedMs', () => {
  it('formats sign and one decimal', () => {
    expect(signedMs(0)).toBe('+0.0 ms');
    expect(signedMs(-0.04)).toBe('−0.0 ms');
    expect(signedMs(12.345)).toBe('+12.3 ms');
  });
});
