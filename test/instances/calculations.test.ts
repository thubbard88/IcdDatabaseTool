import { describe, expect, it } from 'vitest';
import { named } from '../../src/storage/names';
import { keptDesign, withDesign } from '../../src/storage/records';
import { busBounds } from '../../src/webview/lib/busBound';
import { busLoad } from '../../src/webview/lib/busLoad';
import { runChecks } from '../../src/webview/lib/checks';
import { receiverDelays } from '../../src/webview/lib/endToEndDelay';
import { setFrameFor } from '../../src/webview/lib/frameReach';
import { healthOf } from '../../src/webview/lib/health';
import { DEFAULT_METHOD } from '../../src/webview/lib/sampling';
import { checksOf, deliveriesOf } from '../../src/webview/lib/shared';
import { busCycleMs, timingPaths } from '../../src/webview/lib/timing';
import { sampleProject } from '../../src/webview/model/sample';
import type { Project } from '../../src/webview/model/types';
import { byHand } from '../present';
import { classicBits, worstResponse, type RefMessage } from '../reference/can';
import { copy, threeAdcs } from './fixtures';

/** The corrected calculations (#180) for a definition that three LRUs send on one 500 kbit/s bus, 8 bytes at 50 Hz unless said otherwise. */
const IDS = ['0x18F', '0x190', '0x191'];
function three({ ids = IDS, ...shared }: { ids?: string[]; payloadBytes?: number; priority?: number; rateHz?: number } = {}) {
  const s = threeAdcs({ shared: true, released: false, configurable: ['address', 'rate'] });
  const d = copy(s.d);
  for (const f of d.definitions.flatMap((x) => x.revisions).flatMap((r) => r.encodings).flatMap((e) => e.frames)) Object.assign(f, { rateHz: 50, jitterMs: 0 }, shared);
  let p = named(withDesign(sampleProject(), d));
  const frames = s.messages.map((id) => p.realizations.find((r) => r.messageId === id)!.frames[0].id);
  frames.forEach((id, i) => { if (ids[i] !== '0x18F') p = setFrameFor(p, id, 'address', true, { address: ids[i] }); });
  return { p, frames, bus: p.buses[0] };
}
const bounds = (p: Project, frames: string[]) => { const got = busBounds(p, p.buses[0]); return frames.map((f) => got.get(f)!); };
const reference = (order: number[], hz = [50, 50, 50]) => {
  const all = order.map((priority, i): RefMessage => ({ priority, time: classicBits({ bytes: 8, extended: false }) * 2000, period: 1e9 / hz[i], jitter: 0 }));
  return all.map((m) => worstResponse(all, m, 2000)! / 1e6);
};
const latency = (p: Project) => healthOf(p, checksOf(p), deliveriesOf(p)).rows.find((r) => r.id === 'latency')!.items.map((x) => x.verdict);

describe('the bound of each source', () => {
  it('goes by its own ID, whatever priority the definition has beside it', () => {
    const { p, frames } = three({ ids: ['0x191', '0x18F', '0x190'], priority: 5 });
    bounds(p, frames).forEach((b, i) => expect(b.status === 'bounded' && b.ms).toBeCloseTo(reference([2, 0, 1])[i], 9));
    expect(runChecks(p).findings.filter((x) => x.rule === 'priority')).toHaveLength(3);
  });
  it('goes by its own rate, and so does its part of the load', () => {
    const { p, frames, bus } = three();
    const one = busLoad(p, bus).pct / 3;
    const q = setFrameFor(p, frames[0], 'rate', true, { rateHz: 1000 });
    bounds(q, frames).forEach((b, i) => expect(b.status === 'bounded' && b.ms).toBeCloseTo(reference([0, 1, 2], [1000, 50, 50])[i], 9));
    expect(busLoad(q, bus).pct).toBeCloseTo(one * (20 + 1 + 1), 9);
  });
  it('is none where two of them have one ID, and nothing on the bus then passes', () => {
    const { p, frames } = three({ ids: ['0x18F', '0x18F', '0x191'] });
    expect(bounds(p, frames).map((b) => b.status)).toContain('unknown');
    expect(latency(p)).not.toContain('Verified');
  });
  it('is none for any of them when the payload does not fit one frame, and nothing passes', () => {
    const { p, frames } = three({ payloadBytes: 9 });
    expect(bounds(p, frames).map((b) => b.status)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(timingPaths(p).every((t) => t.bound.status !== 'bounded')).toBe(true);
    expect(latency(p)).not.toContain('Verified');
    expect(latency(three().p)).toContain('Verified');
  });
});

it('each source is sent once in the load and in the cycle of the bus', () => {
  const { p, bus } = three();
  const bits = classicBits({ bytes: 8, extended: false });
  expect(busLoad(p, bus).pct).toBeCloseTo(((3 * bits * 50) / 500_000) * 100, 9);
  expect(busCycleMs(p, bus)).toBeCloseTo((3 * bits) / 500, 9);
});

it('the largest value error and the wait for a later sample count the period of the source and that of the reader', () => {
  const { p: base, frames } = three();
  const moving = base.signals.find((s) => s.name === '[Calibrated Airspeed]')!;
  const p = { ...setFrameFor(base, frames[0], 'rate', true, { rateHz: 10 }), signals: base.signals.map((s) => (s === moving ? { ...s, maxRate: 10 } : s)), devices: base.devices.map((d) => (d.name === undefined && d.id.startsWith('FCC') ? { ...d, sampling: { method: DEFAULT_METHOD, rateHz: 50 } } : d)) };
  const errors = Object.fromEntries(receiverDelays(timingPaths(p)).filter((r) => r.path.signal.id === moving.id && r.receiver === 'FCC-2').map((r) => [r.path.source, r.error!.worst]));
  // 10 a second, over 100 or 20 ms between frames and 20 ms between readings.
  expect(errors).toEqual({ 'ADC-L': expect.closeTo(1.2, 9), 'ADC-C': expect.closeTo(0.4, 9) });
});

it('a shared definition gives the figures of as many separate messages', () => {
  const { p: base, frames, bus } = three({ priority: 5 });
  const p = setFrameFor(base, frames[1], 'rate', true, { rateHz: 100 });
  const apart = byHand(p);
  expect(keptDesign(apart).definitions).toHaveLength(3);
  expect(keptDesign(p).definitions).toHaveLength(1);
  const figures = (q: Project) => ({
    bounds: [...busBounds(q, bus)], load: busLoad(q, bus).pct, cycle: busCycleMs(q, bus), verdicts: latency(q),
    paths: receiverDelays(timingPaths(q)).map((r) => [r.path.frame.id, r.path.signal.id, r.receiver, r.status, r.knownMs, r.marginMs, r.error, r.path.busMs]),
  });
  expect(figures(p)).toEqual(figures(apart));
});
