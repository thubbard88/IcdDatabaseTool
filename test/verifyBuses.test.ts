import { describe, expect, it } from 'vitest';
import { busBounds } from '../src/webview/lib/busBound';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import { receiverDelays } from '../src/webview/lib/endToEndDelay';
import { sendMs } from '../src/webview/lib/protocols';
import { setDeviceSampling } from '../src/webview/lib/sampling';
import { timingPaths } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Frame, Project } from '../src/webview/model/types';
import { ARINC429_BITS, ethernetBits, serialBits, slotEnd, UDP_IPV4_BYTES } from './reference/links';
import { random } from './reference/random';

/** The buses other than CAN, and the sum of a delay, against an independent reference (#180). See docs/analysis.md. */
const busOf = (protocol: string, settings: [string, string][] = []) =>
  settings.reduce((p, [l, v]) => setBusSetting(p, 'B-1', l, v), addBus(sampleProject(), 'B-1', protocol)).buses.find((b) => b.name === 'B-1')!;
const frame = (payloadBytes: number, more: Partial<Frame> = {}): Frame => ({ id: 'F-1', rateHz: 50, payloadBytes, ...more });

describe('the time of one transfer', () => {
  it('ARINC 429: 32 bits and the gap', () => {
    expect(sendMs(busOf('ARINC 429'), [frame(4)])).toBeCloseTo(ARINC429_BITS / 100, 12);
    expect(sendMs(busOf('ARINC 429', [['Minimum word gap', '10 bits']]), [frame(4)])).toBeCloseTo((32 + 10) / 100, 12);
  });
  it('Ethernet: header, padding, preamble and gap, with and without a tag', () => {
    for (const [vlan, tagged] of [['None', false], ['VLAN 10', true]] as const) {
      const bus = busOf('Ethernet', [['VLAN', vlan]]);
      for (const bytes of [0, 1, 17, 18, 19, 22, 100, 1472]) {
        const [got, least] = [sendMs(bus, [frame(bytes)]), ethernetBits(bytes + UDP_IPV4_BYTES, tagged) / 100_000];
        // A switch may add the tag after the padding, so a small tagged frame can be 4 bytes longer than the shortest.
        expect(got, `${vlan} ${bytes}`).toBeGreaterThanOrEqual(least - 1e-12);
        expect(got, `${vlan} ${bytes}`).toBeLessThanOrEqual(least + (tagged ? 32 / 100_000 : 0) + 1e-12);
      }
    }
  });
  it('RS-422: every byte with its start, parity and stop bits', () => {
    for (const data of [7, 8]) for (const parity of ['None', 'Even']) for (const stop of [1, 2]) {
      const bus = busOf('RS-422', [['Data bits', String(data)], ['Parity', parity], ['Stop bits', String(stop)]]);
      expect(sendMs(bus, [frame(33)])).toBeCloseTo(serialBits(33, data, parity !== 'None', stop) / 115.2, 9);
    }
  });
});

describe('FlexRay static slots', () => {
  it('no frame that is queued no more often than its slot comes round arrives after its bound', () => {
    const r = random(9);
    let nearest = 0;
    for (let i = 0; i < 200; i++) {
      const repetition = r.pick([1, 2, 4, 8]);
      const every = repetition * 5;
      const periodMs = every * (1 + r.next());
      const jitterMs = r.pick([0, 1, every, 2.5 * every]);
      const slot = r.whole(1, 60);
      const f = frame(16, { address: `${slot}, ${r.whole(0, repetition - 1)}/${repetition}, A`, rateHz: 1000 / periodMs, jitterMs });
      const p = { ...sampleProject(), buses: [busOf('FlexRay')], realizations: [{ id: 'R', messageId: 'M', bus: 'B-1', title: '', frames: [f] }] } as Project;
      const b = busBounds(p, p.buses[0]).get('F-1')!;
      if (b.status !== 'bounded') return expect.fail(JSON.stringify(b));
      // One instance after another: each takes the first slot after it is queued that no earlier one has.
      let [last, phase] = [-Infinity, r.next() * periodMs];
      for (let n = 0; n < 300; n++) {
        const due = phase + n * periodMs;
        const late = r.pick([0, 1, r.next()]) * jitterMs;
        const end = Math.max(slotEnd(due + late, slot * 0.05, every, 0.05), last + every);
        last = end;
        expect(end - due, JSON.stringify(f)).toBeLessThanOrEqual(b.ms + 1e-9);
        nearest = Math.max(nearest, (end - due) / b.ms);
      }
    }
    expect(nearest).toBeGreaterThan(0.95);
  });
});

describe('buses that record no order', () => {
  it.each(['ARINC 429', 'Ethernet', 'RS-422'])('%s has a bound for a frame that is alone, and none for two', (protocol) => {
    const bus = busOf(protocol);
    const on = (n: number) => {
      const p = { ...sampleProject(), buses: [bus], realizations: Array.from({ length: n }, (_, i) => ({ id: `R-${i}`, messageId: `M-${i}`, bus: 'B-1', title: '', frames: [frame(4, { id: `F-${i}`, address: `020${i + 1}`, jitterMs: 2 })] })) } as Project;
      return [...busBounds(p, bus as Bus).values()];
    };
    expect(on(1)).toEqual([{ status: 'bounded', ms: expect.closeTo(sendMs(bus, [frame(4)]) + 2, 9) }]);
    expect(on(2).map((b) => b.status)).toEqual(['unknown', 'unknown']);
  });
});

describe('the sum of a delay and its margin', () => {
  const K: Record<string, number> = { zoh: 0, foh: 1, interp: 1, 'predictive-foh': 0, nearest: 0.5 };
  const configured = (method: string, rateHz: number) => ['FCC-A', 'FCC-B', 'EICAS'].reduce((p, id) => setDeviceSampling(p, id, { method, rateHz }), sampleProject());
  it('is the specified delay, the bus, one reading and what the method adds', () => {
    for (const [method, k] of Object.entries(K)) for (const hz of [10, 33, 400]) for (const d of receiverDelays(timingPaths(configured(method, hz)))) {
      if (d.path.busMs === undefined) continue;
      const own = d.path.signal.latencyMs! + d.path.busMs + 1000 / hz + k * (1000 / d.path.frame.rateHz + 1000 / hz);
      expect(d.worstMs).toBeCloseTo(own, 9);
      expect(d.marginMs).toBeCloseTo(d.path.signal.endToEndMs! - own, 9);
      expect(d.late).toBe(own > d.path.signal.endToEndMs! + 1e-9);
    }
  });
  it('is never complete, bounded or a margin while an input is missing', () => {
    const p = configured('zoh', 50);
    const without: [string, Project][] = [
      ['specified delay', { ...p, signals: p.signals.map((s) => ({ ...s, latencyMs: undefined })) }],
      ['receiver rate', { ...p, devices: p.devices.map((d) => ({ ...d, sampling: undefined })) }],
      ['sampling method', { ...p, devices: p.devices.map((d) => ({ ...d, sampling: { method: 'gone', rateHz: 50 } })) }],
    ];
    for (const [what, q] of without) {
      const all = receiverDelays(timingPaths(q));
      expect(all.length, what).toBeGreaterThan(0);
      for (const d of all) { expect(['incomplete', 'overloaded'], what).toContain(d.status); expect(d.marginMs, what).toBeUndefined(); }
    }
  });
});
