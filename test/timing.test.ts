import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import { busCycleMs, marginMs, signedMs, timingPaths } from '../src/webview/lib/timing';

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
    expect(paths.find((x) => x.bus.name === 'CAN-A')!.busMs.toFixed(2)).toBe('1.27');
    expect(paths.find((x) => x.bus.name === 'A429-TX3')!.busMs.toFixed(2)).toBe('1.44');
  });
  it('[Calibrated Airspeed] on CAN-A: 21.3 ms against 20 ms, margin -1.3', () => {
    const x = paths.find((q) => q.signal.name === CAS && q.bus.name === 'CAN-A')!;
    expect(x.waitMs).toBe(20);
    expect(x.limitMs).toBe(20);
    expect(x.waitMs + x.busMs).toBeCloseTo(21.27, 5);
    expect((x.waitMs + x.busMs).toFixed(1)).toBe('21.3');
    expect(marginMs(x, true)).toBeCloseTo(-1.27, 5);
    expect(signedMs(marginMs(x, true))).toBe('−1.3 ms');
    expect(marginMs(x, false)).toBeCloseTo(18.73, 5);
    expect(signedMs(marginMs(x, false))).toBe('+18.7 ms');
    expect(x.receivers).toEqual(['FCC-A', 'FCC-B']);
    expect(x.frameBits).toBe(135);
    expect(x.frameMs).toBeCloseTo(0.27, 5);
  });
  it('A429 paths use per-label rates', () => {
    const x = paths.filter((q) => q.bus.name === 'A429-TX3').map((q) => [q.signal.name, q.waitMs]);
    expect(x).toEqual([[CAS, 20], ['[Baro Altitude]', 20], ['[Mach]', 40], ['[Static Air Temp]', 200]]);
    expect(paths.find((q) => q.bus.name === 'A429-TX3')!.receivers).toEqual(['EICAS']);
  });
  it('sorted by tightest limit within a realization', () => {
    const can = paths.filter((x) => x.bus.name === 'CAN-A').map((x) => x.limitMs);
    expect(can).toEqual([...can].sort((a, b) => a - b));
  });
  it('excludes examples and signals without latency', () => {
    expect(paths.some((x) => x.realization.example)).toBe(false);
    const q = sampleProject();
    q.signals.find((s) => s.name === CAS)!.latencyMs = undefined;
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
