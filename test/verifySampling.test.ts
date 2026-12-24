import { describe, expect, it } from 'vitest';
import { analogDelay } from '../src/webview/lib/analogDelay';
import { analogItems } from '../src/webview/lib/analog';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { STANDARD_METHODS, receiverSampling, spacing, valueError } from '../src/webview/lib/sampling';
import { rateFor, timingPaths } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Device, Signal } from '../src/webview/model/types';
import { analogProject } from './analogFixture';
import { random } from './reference/random';
import { samplingErrors, takenAt } from './reference/signals';

/** The value error from sampling against a simulation of clocks that are not in step (#180). See docs/analysis.md. Times in ms. */
const KIND = { zoh: 'hold', foh: 'line', interp: 'line', 'predictive-foh': 'extend', nearest: 'nearest' } as const;
const sine = (amplitude: number, hz: number): { signal: Signal; at: (ms: number) => number } => ({
  signal: { id: 'S', name: 'S', type: 'float', min: -amplitude, max: amplitude, bandwidthHz: hz, maxRate: 2 * Math.PI * hz * amplitude } as Signal,
  at: (ms) => amplitude * Math.sin((2 * Math.PI * hz * ms) / 1000),
});

describe('the largest value error from sampling', () => {
  it('is never below what clocks out of step do, for any standard method', () => {
    const r = random(5);
    const closest = Object.fromEntries(STANDARD_METHODS.map((m) => [m.id, 0]));
    for (let i = 0; i < 120; i++) {
      const chain = Array.from({ length: r.whole(1, 3) }, () => { const period = r.pick([5, 10, 20, 33.3, 50]) * (1 + r.next() / 50); return { period, phase: r.next() * period }; });
      const held = spacing(chain.map((x) => x.period)).worst;
      const { signal, at } = sine(r.pick([1, 50]), r.pick([0.1, 0.5, 1]));
      const seen = samplingErrors(chain, at, 1000, 5000, 0.37);
      for (const m of STANDARD_METHODS) {
        const { worst } = valueError(m, { ...signal, min: undefined, max: undefined }, held)!;
        expect(seen[KIND[m.id as keyof typeof KIND]], `${m.id} ${JSON.stringify(chain)}`).toBeLessThanOrEqual(worst * (1 + 1e-9));
        closest[m.id] = Math.max(closest[m.id], seen[KIND[m.id as keyof typeof KIND]] / worst);
      }
    }
    // Not only safe, but reached by a value that is held.
    expect(closest.zoh).toBeGreaterThan(0.9);
  });
});

describe('the delay of a method that waits for the next value', () => {
  it('is never below what a ramp as long as the last gap takes', () => {
    const r = random(6);
    let nearest = 0;
    for (let i = 0; i < 300; i++) {
      const [frame, reading] = [r.pick([5, 10, 20, 40]), r.pick([5, 10, 20, 40])].map((x) => { const period = x * (1 + r.next() / 20); return { period, phase: r.next() * period }; });
      const s = receiverSampling({ samplingMethods: [] } as never, { id: 'RX', sampling: { method: 'interp', rateHz: 1000 / reading.period } } as Device, frame.period);
      const claimed = s.sampleMs!.worst + s.methodMs!.worst;
      let [seen, last, readAt] = [0, NaN, NaN];
      for (let n = 10; n < 400; n++) {
        const now = reading.phase + n * reading.period;
        const taken = takenAt([frame], now);
        if (taken === last) continue;
        // From the arrival of the value to the end of the ramp to it.
        if (!Number.isNaN(last)) seen = Math.max(seen, now - taken + now - readAt);
        [last, readAt] = [taken, now];
      }
      expect(seen, `${frame.period} ${reading.period}`).toBeLessThanOrEqual(claimed + 1e-9);
      nearest = Math.max(nearest, seen / claimed);
    }
    expect(nearest).toBeGreaterThan(0.95);
  });
});

describe('#180: the sum of the periods reaches the project', () => {
  const p = sampleProject();
  const airspeed = (q = p) => receiverDelays(timingPaths(q)).find((r) => r.path.signal.id === 'ICD-SIG-0611' && r.receiver === 'EICAS')!;
  it('on a bus: 10 kt/s for 20 ms between frames and 20 ms between readings', () => {
    expect(airspeed().error!.worst).toBeCloseTo(0.4, 9);
    expect(airspeed().error!.nominal).toBeCloseTo(0.2, 9);
  });
  it('on an analog link, over every sampler of the path', () => {
    const q = analogProject();
    const item = analogItems(q)[0];
    const d = analogDelay(q, item, item.channel.receivers[0]);
    expect(d.error!.worst).toBeCloseTo((d.item.signal!.maxRate! * (1 + 5)) / 1000, 9);
  });
  it('in the rate that is proposed for a path that is late', () => {
    // Readings every 10 ms, so interpolation takes up to 10 ms more than the frame period.
    const q = { ...p, devices: p.devices.map((d) => (d.id === 'EICAS' ? { ...d, sampling: { method: 'interp', rateHz: 100 } } : d)) };
    const path = airspeed(q).path;
    const only = { ...path, results: path.results.filter((r) => r.receiver === 'EICAS') };
    const fixed = airspeed(q).knownMs!.worst - airspeed(q).sampling.methodMs!.worst;
    const at = (limitMs: number) => rateFor({ ...only, results: only.results.map((r) => ({ ...r, limitMs })) }, [50, 100, 200]);
    expect(at(fixed + 30)).toBe(50);
    expect(at(fixed + 20)).toBe(100);
    expect(at(fixed + 15)).toBe(200);
    expect(at(fixed + 14.9)).toBeUndefined();
  });
});
