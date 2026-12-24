import { describe, expect, it } from 'vitest';
import { busBounds, responseTime, type PeriodicFrame } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { runChecks } from '../src/webview/lib/checks';
import { busCycleMs } from '../src/webview/lib/timing';
import { classicBits as productionBits } from '../src/webview/lib/protocols/can';
import { fdBits as productionFd } from '../src/webview/lib/protocols/canFd';
import { sampleProject } from '../src/webview/model/sample';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import type { Bus, Frame, Project } from '../src/webview/model/types';
import { classicBits, fdBits, fdSize, frameOnTheWire, worstResponse, type RefMessage } from './reference/can';
import { simulateCan, type SimulatedMessage } from './reference/canSimulation';
import { random } from './reference/random';

/**
 * CAN and CAN FD against an independent reference and a simulation (#180). See docs/analysis.md. The reference counts in
 * whole bit times. The workbench counts in ms, so the two may differ by rounding: 1e-9 of a figure, never more.
 */
const BIT_MS = 0.002;
const production = (all: RefMessage[], one: RefMessage) =>
  responseTime(all.map((m): PeriodicFrame => ({ id: String(m.priority), priority: m.priority, sendMs: m.time * BIT_MS, periodMs: m.period * BIT_MS, jitterMs: m.jitter * BIT_MS })), String(one.priority), BIT_MS);
const near = (ms: number, bits: number) => expect(Math.abs(ms - bits * BIT_MS), `${ms / BIT_MS} against ${bits} bits`).toBeLessThanOrEqual(1e-9 * Math.max(1, bits * BIT_MS));

/** Three frames of 125 bits at 125 kbit/s: Davis et al. 2007, and the lecture by Davis cited in docs/analysis.md. */
const PUBLISHED: RefMessage[] = [
  { priority: 1, period: 312.5, jitter: 0, time: 125 }, { priority: 2, period: 437.5, jitter: 0, time: 125 }, { priority: 3, period: 437.5, jitter: 0, time: 125 },
].map((m) => ({ ...m, period: m.period * 2, time: m.time * 2 })); // half bits, to keep them whole

const network = (r: ReturnType<typeof random>, load: number, jitter: number): RefMessage[] => {
  const n = r.whole(2, 8);
  const times = Array.from({ length: n }, () => classicBits({ bytes: r.whole(0, 8), extended: r.next() < 0.5 }));
  const shares = times.map(() => 0.1 + r.next());
  const sum = shares.reduce((a, b) => a + b, 0);
  return times.map((time, i) => {
    const period = Math.ceil(time / ((shares[i] / sum) * load));
    return { priority: i, time, period, jitter: Math.floor(r.next() * jitter * period) };
  }).map((m, _i, all) => ({ ...m, priority: all.length - 1 - m.priority }));
};

describe('the reference itself', () => {
  it('gives the published response times, the second instance of C being the worst', () => {
    expect(PUBLISHED.map((m) => worstResponse(PUBLISHED, m, 2)! / 250)).toEqual([2, 3, 3.5]);
  });
  it('gives the published frame lengths', () => {
    for (let bytes = 0; bytes <= 8; bytes++) {
      expect(classicBits({ bytes, extended: false })).toBe(55 + 10 * bytes);
      expect(classicBits({ bytes, extended: true })).toBe(80 + 10 * bytes);
    }
    expect(fdBits({ bytes: 16, extended: false })).toEqual({ slow: 33, fast: 195 });
    expect(fdBits({ bytes: 64, extended: false })).toEqual({ slow: 33, fast: 680 });
    expect(fdBits({ bytes: 8, extended: true })).toEqual({ slow: 57, fast: 114 });
    expect(fdBits({ bytes: 64, extended: true })).toEqual({ slow: 57, fast: 679 });
  });
});

describe('frame lengths', () => {
  it('are those of the reference', () => {
    for (const extended of [false, true]) {
      for (let bytes = 0; bytes <= 8; bytes++) expect(productionBits(bytes, extended)).toBe(classicBits({ bytes, extended }));
      for (let bytes = 0; bytes <= 64; bytes++) { const { slow, fast } = fdBits({ bytes, extended }); expect(productionFd(fdSize(bytes), extended)).toEqual({ nominal: slow, data: fast }); }
    }
  });
  it('are never below a real frame with its CRC and stuff bits', () => {
    const r = random(1);
    for (let i = 0; i < 20_000; i++) {
      const extended = r.next() < 0.5;
      // Runs of equal bits need the most stuff bits.
      const data = Array.from({ length: r.whole(0, 8) }, () => r.pick([0, 0xff, 0x0f, 0xf0, 0x87, 0x78, 0xc3, 0x3c, 0xe1, 0x1e, r.whole(0, 255)]));
      const id = r.pick([0, extended ? 0x1fffffff : 0x7ff, extended ? 0x1e1e1e1e % 2 ** 29 : 0x787, r.whole(0, extended ? 0x1fffffff : 0x7ff)]);
      expect(frameOnTheWire(id, extended, data).length).toBeLessThanOrEqual(productionBits(data.length, extended));
    }
  });
});

describe('response times', () => {
  it('are the published ones', () => {
    const at = (m: RefMessage) => responseTime(PUBLISHED.map((x) => ({ id: String(x.priority), priority: x.priority, sendMs: x.time / 250, periodMs: x.period / 250 })), String(m.priority), 2 / 250);
    expect(PUBLISHED.map(at)).toEqual([2, 3, 3.5].map((ms) => ({ status: 'bounded', ms })));
  });
  it.each([[0.3, 0], [0.7, 0.5], [0.95, 0.2], [0.99, 1], [0.8, 3]])('at a load of %f and jitter up to %f periods are those of the reference, and nothing simulated is slower', (load, jitter) => {
    const r = random(Math.round(load * 100 + jitter * 7));
    let several = 0;
    for (let i = 0; i < 150; i++) {
      const all = network(r, load, jitter);
      const reference = all.map((m) => worstResponse(all, m, 1));
      const bounds = all.map((m) => production(all, m));
      bounds.forEach((b, at) => {
        if (reference[at] === null) expect(b.status).toBe('overload');
        else if (b.status === 'bounded') near(b.ms, reference[at]!);
        else expect.fail(`no bound where the reference has ${reference[at]}`);
        if (reference[at]! > all[at].period) several++;
      });
      // From everything at once behind the longest lower frame, and from random phases, with the first instance latest.
      for (const worst of [true, false]) {
        const longest = all.reduce((a, b) => (b.time > a.time ? b : a));
        const run = all.map((m): SimulatedMessage => ({
          ...m, phase: worst ? (m === longest ? 0 : 1) + Math.max(...all.map((x) => x.jitter)) - m.jitter : r.whole(0, m.period),
          delay: worst ? (k) => (k ? 0 : m.jitter) : (k) => (k * 7919 * (m.priority + 3)) % (m.jitter + 1),
          length: () => m.time,
        }));
        const end = Math.min(60 * Math.max(...all.map((m) => m.period)), 400_000);
        simulateCan(run, 1, end).forEach((seen, at) => { if (reference[at] !== null) expect(seen).toBeLessThanOrEqual(reference[at]!); });
      }
    }
    if (load > 0.9) expect(several).toBeGreaterThan(0);
  });
  it('have no bound at 100% and above', () => {
    const full: RefMessage[] = [{ priority: 1, period: 200, jitter: 0, time: 100 }, { priority: 2, period: 200, jitter: 0, time: 100 }];
    expect(production(full, full[1]).status).toBe('overload');
    expect(production(full, full[0]).status).toBe('bounded');
    expect(production(full.map((m) => ({ ...m, period: 199 })), { ...full[1], period: 199 }).status).toBe('overload');
  });
  it('hold for a bus without errors only: one error is enough to be over', () => {
    const all: RefMessage[] = [{ priority: 1, period: 5000, jitter: 0, time: 135 }, { priority: 2, period: 5000, jitter: 0, time: 135 }];
    const b = production(all, all[0]);
    const once = worstResponse(all, all[0], 1, { recovery: 31, count: () => 1 })!;
    let hits = 0;
    const [seen] = simulateCan(all.map((m) => ({ ...m, phase: m.priority === 1 ? 1 : 0, delay: () => 0, length: () => m.time })), 1, 4000, (start, length) => (start > 100 && !hits++ ? { sent: length, recovery: 31 } : null));
    expect(b.status === 'bounded' && b.ms).toBeCloseTo(270 * BIT_MS);
    expect(seen).toBeGreaterThan(270);
    expect(seen).toBeLessThanOrEqual(once);
  });
});

const onBus = (protocol: string, frames: Frame[], settings: [string, string][] = [], more: Partial<Project> = {}): { p: Project; bus: Bus } => {
  const made = settings.reduce((p, [l, v]) => setBusSetting(p, 'B-1', l, v), addBus(sampleProject(), 'B-1', protocol));
  const bus = made.buses.find((b) => b.name === 'B-1')!;
  const messages = frames.map((_, i) => ({ id: `M-${i}`, name: `Message_${i}`, subsystemId: 'air', signalIds: [], requirements: [] }));
  const port = [{ name: 'P1', bus: 'B-1' }];
  const device = (id: string) => ({ id, title: id, diagram: { x: 0, y: 0 }, ports: port });
  const p = { ...made, buses: [bus], messages, devices: [device('TX'), device('TX2')], roles: Object.fromEntries(messages.map((m) => [m.id, { TX: 'P' as const }])), mappings: [], discreteLinks: [], connectors: [], signals: [],
    realizations: frames.map((f, i) => ({ id: `R-${i}`, messageId: `M-${i}`, bus: 'B-1', title: '', frames: [f] })), ...more } as Project;
  return { p, bus };
};
const frame = (n: number, more: Partial<Frame> = {}): Frame => ({ id: `F-${n}`, address: `0x${(0x100 + n).toString(16)}`, rateHz: 50, payloadBytes: 8, ...more });

describe('from the project to the bound', () => {
  it.each([['CAN', '11-bit'], ['CAN', '29-bit'], ['CAN FD', '11-bit'], ['CAN FD', '29-bit']])('%s with %s identifiers', (protocol, identifiers) => {
    const r = random(protocol.length + identifiers.charCodeAt(0));
    for (let i = 0; i < 40; i++) {
      const frames = Array.from({ length: r.whole(2, 7) }, (_, n) => frame(n, { payloadBytes: protocol === 'CAN' ? r.whole(1, 8) : r.pick([1, 8, 9, 16, 17, 33, 64]), rateHz: r.pick([10, 20, 50, 100, 200]), jitterMs: r.pick([undefined, 0, 1, 5]) }));
      const { p, bus } = onBus(protocol, frames, [['Identifier length', identifiers]]);
      // Whole nanoseconds: 2000 a bit at 500 kbit/s, 500 at 2 Mbit/s.
      const extended = identifiers === '29-bit';
      const all = frames.map((f, n): RefMessage => {
        const { slow, fast } = protocol === 'CAN' ? { slow: classicBits({ bytes: f.payloadBytes!, extended }), fast: 0 } : fdBits({ bytes: f.payloadBytes!, extended });
        return { priority: n, time: slow * 2000 + fast * 500, period: 1e9 / f.rateHz, jitter: (f.jitterMs ?? 0) * 1e6 };
      });
      const got = busBounds(p, bus);
      all.forEach((m, n) => { const b = got.get(`F-${n}`)!; expect(b.status === 'bounded' && b.ms).toBeCloseTo(worstResponse(all, m, 2000)! / 1e6, 8); });
      expect(busLoad(p, bus).pct).toBeCloseTo(all.reduce((sum, m) => sum + m.time / m.period, 0) * 100, 8);
    }
  });

  /** Two frames of 135 bits and one of 125, first in the order of their IDs. Whole ns. */
  const reference = (frames: Frame[], order: number[]) => {
    const all = frames.map((f, n): RefMessage => ({ priority: order[n], time: classicBits({ bytes: f.payloadBytes!, extended: false }) * 2000, period: 1e9 / f.rateHz, jitter: 0 }));
    return all.map((m) => worstResponse(all, m, 2000)! / 1e6);
  };
  const statuses = (p: Project, bus: Bus) => [...busBounds(p, bus).values()].map((b) => b.status);

  it('goes by the ID whatever priority is stored beside it, and says so in Checks', () => {
    const frames = [frame(0, { priority: 9 }), frame(1), frame(2, { priority: 1, payloadBytes: 7 })];
    const { p, bus } = onBus('CAN', frames);
    [...busBounds(p, bus).values()].forEach((b, n) => expect(b.status === 'bounded' && b.ms).toBeCloseTo(reference(frames, [0, 1, 2])[n], 9));
    expect(runChecks(p).findings.filter((x) => x.rule === 'priority').map((x) => x.text)).toEqual([
      expect.stringContaining('Priority 9 is stored beside ID 0x100. The bus goes by the ID'), expect.stringContaining('Priority 1 is stored beside ID 0x102.'),
    ]);
    const same = onBus('CAN', [frame(0, { priority: 0x100 }), frame(1)]);
    expect(runChecks(same.p).findings.some((x) => x.rule === 'priority')).toBe(false);
  });
  it('proves nothing from a stored priority alone, but estimates by it', () => {
    const frames = [frame(0, { address: undefined, priority: 0x200 }), frame(1)];
    const { p, bus } = onBus('CAN', frames);
    const bounds = [...busBounds(p, bus).values()];
    expect(bounds.map((b) => b.status)).toEqual(['unknown', 'unknown']);
    bounds.forEach((b, n) => expect(b.status === 'unknown' && b.ms).toBeCloseTo(reference(frames, [1, 0])[n], 9));
  });
  it('counts a frame that two LRUs send twice in the load, and bounds nothing on that bus', () => {
    const { p, bus } = onBus('CAN', [frame(0), frame(1), frame(2)]);
    const q = { ...p, roles: { ...p.roles, 'M-0': { TX: 'P', TX2: 'P' } } } as Project;
    expect(statuses(p, bus)).toEqual(['bounded', 'bounded', 'bounded']);
    expect([...busBounds(q, bus).values()].map((b) => b.status === 'unknown' && b.reason)).toEqual(Array(3).fill(expect.stringMatching(/^Message_0 is sent by TX and TX2/)));
    expect(busLoad(q, bus).pct).toBeCloseTo((busLoad(p, bus).pct * 4) / 3, 9);
    expect(busCycleMs(q, bus)).toBeCloseTo((busCycleMs(p, bus) * 4) / 3, 9);
  });
  it('is overloaded when only the second sender makes it so', () => {
    const { p, bus } = onBus('CAN', [frame(0, { rateHz: 2000 })]);
    expect(statuses(p, bus)).toEqual(['bounded']);
    expect(statuses({ ...p, roles: { 'M-0': { TX: 'P', TX2: 'P' } } } as Project, bus)).toEqual(['overload']);
  });
  it.each([['CAN', 20], ['Ethernet', 8000], ['ARINC 429', 8]])('bounds nothing on %s beside or for a payload of %i bytes, which does not fit one frame', (protocol, payloadBytes) => {
    const at = (n: number) => (protocol === 'ARINC 429' ? `020${n + 1}` : `0x10${n}`);
    const alone = onBus(protocol, [frame(0, { payloadBytes, address: at(0) })]);
    expect(statuses(alone.p, alone.bus)).toEqual(['unknown']);
    const beside = onBus(protocol, [frame(0, { address: at(0), payloadBytes: 4 }), frame(1, { address: at(1), payloadBytes })]);
    expect([...busBounds(beside.p, beside.bus).values()].map((b) => b.status === 'unknown' && b.reason)).toEqual(Array(2).fill(expect.stringMatching(/^F-1 has .* bytes, but .* carries at most/)));
  });
});
