import { describe, expect, it } from 'vitest';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad, frameBits, limitText } from '../src/webview/lib/busLoad';
import { setBusSetting } from '../src/webview/lib/busEdit';
import { assumptions, runChecks } from '../src/webview/lib/checks';
import { migrateCanFd } from '../src/webview/lib/protocols/migrateCanFd';
import { timingPaths, untimed } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Project } from '../src/webview/model/types';
import { fixture, prioritised } from './timingFixture';

const RULE = 'Every bus is under its load limit';
const can = (p: Project) => p.buses.find((b) => b.name === 'CAN-A')!;
const f = (payloadBytes: number, address?: string) => ({ id: 'f', rateHz: 1, payloadBytes, address });
const extended = (p: Project) => setBusSetting(p, 'CAN-A', 'Identifier length', '29-bit');
const fd = (p: Project) => setBusSetting(p, 'CAN-A', 'Variant', 'CAN FD');

/** Bits sent for the worst bit pattern: a stuff bit follows every five equal bits and counts towards the next five. */
function stuffed(bits: number): number {
  let sent = 0;
  let run = 0;
  let level = 1;
  for (let i = 0; i < bits; i++) {
    // The worst data keeps repeating the last level sent, so every run fills as soon as it can.
    run += 1;
    sent += 1;
    // No stuff bit is needed after the last bit: the delimiter that follows is outside the stuffed part.
    if (run === 5 && i < bits - 1) { level = 1 - level; sent += 1; run = 1; }
  }
  return sent;
}

describe('29-bit identifiers (#32)', () => {
  const p = extended(sampleProject());
  it('sizes a frame by the identifier length of its bus', () => {
    expect(frameBits(can(sampleProject()), f(8))).toBe(135);
    expect(frameBits(can(p), f(8))).toBe(160);
  });
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])('matches the published 55 + 10n and 80 + 10n, and stuffing done bit by bit, for %i bytes', (n) => {
    expect(frameBits(can(sampleProject()), f(n))).toBe(55 + 10 * n);
    expect(frameBits(can(p), f(n))).toBe(80 + 10 * n);
    expect(stuffed(34 + 8 * n) + 13).toBe(55 + 10 * n);
    expect(stuffed(54 + 8 * n) + 13).toBe(80 + 10 * n);
  });
  it('changing the setting changes load, transmission time and the bound', () => {
    const before = prioritised(fixture());
    const after = extended(before);
    expect(busLoad(after, can(after)).pct).toBeGreaterThan(busLoad(before, can(before)).pct * 1.15);
    const [a, b] = [timingPaths(before)[0], timingPaths(after)[0]];
    expect([a.bound.status, b.bound.status]).toEqual(['bounded', 'bounded']);
    expect([a.frameBits, b.frameBits]).toEqual([135, 160]);
    expect(b.frameMs).toBeCloseTo(0.32);
    // Six frames, each once: 4 x 160 + 2 x 80 bits.
    expect(b.busMs).toBeCloseTo((4 * 160 + 2 * 80) / 500);
    expect(b.busMs!).toBeGreaterThan(a.busMs!);
  });
  it('an ID above 0x7FF on an 11-bit bus is an address error, is sized as sent, and proves nothing', () => {
    const q = prioritised(fixture());
    q.realizations[1].frames[0].address = '0x18FF0010';
    expect(runChecks(q).findings.some((x) => x.rule === 'address' && /above the largest value, 0x7FF/.test(x.text))).toBe(true);
    expect(frameBits(can(q), q.realizations[1].frames[0])).toBe(160);
    expect(frameBits(can(q), q.realizations[0].frames[0])).toBe(135);
    const bounds = [...busBounds(q, can(q)).values()];
    expect(bounds.every((b) => b.status === 'unknown' && /0x18FF0010 is above/.test(b.reason))).toBe(true);
    // The same for a frame alone on its bus.
    q.realizations = [q.realizations[1]];
    expect([...busBounds(q, can(q)).values()][0].status).toBe('unknown');
  });
  it('lower 29-bit identifiers still go first', () => {
    const q = extended(prioritised(fixture()));
    q.realizations.forEach((r, i) => { r.frames[0].address = `0x18FF00${20 - i}`; });
    const ms = q.realizations.map((r) => { const b = busBounds(q, can(q)).get(r.frames[0].id)!; return b.status === 'bounded' ? b.ms : NaN; });
    expect(ms[0]).toBeGreaterThan(ms[5]);
    expect(runChecks(q).findings.some((x) => x.rule === 'address')).toBe(false);
  });
  it('says which identifier length each bus was sized with', () => {
    const q = extended(sampleProject());
    q.buses.push({ ...can(sampleProject()), name: 'CAN-B', id: 'B' });
    const lines = assumptions(q).filter((x) => x.startsWith('CAN'));
    expect(lines).toHaveLength(2);
    expect(lines.find((x) => x.includes('CAN-A'))).toMatch(/29-bit/);
    expect(lines.find((x) => x.includes('CAN-B'))).toMatch(/11-bit/);
  });
});

describe('CAN FD (#32, a protocol of its own since #46)', () => {
  /** The bus as an older folder with that variant is read. */
  const own = (p: Project, dataRate?: string) => {
    const q = { ...p, buses: p.buses.map(migrateCanFd) };
    return dataRate ? setBusSetting(q, 'CAN-A', 'Data bit rate', dataRate) : q;
  };
  it('is not worked with as a variant of CAN, nor while its data bit rate is not known', () => {
    for (const [q, why] of [[fd(prioritised(fixture())), /Variant of CAN-A cannot be read/], [own(fd(prioritised(fixture()))), /Data bit rate of CAN-A is not set/]] as [Project, RegExp][]) {
      expect(timingPaths(q)).toEqual([]);
      expect(untimed(q)[0].reason).toMatch(why);
      for (const b of busBounds(q, can(q)).values()) expect(b).toMatchObject({ status: 'unknown', reason: expect.stringMatching(why) });
      const r = runChecks(q);
      expect(r.unassessed.some((u) => u.item === 'CAN-A' && why.test(u.text) && /load/.test(u.text))).toBe(true);
      expect(r.passing).not.toContain(RULE);
      expect(r.passing).not.toContain('Every signal with an end-to-end limit is proven to arrive in time');
      expect(assumptions(q).join()).not.toMatch(/CAN FD/);
    }
  });
  it('is bounded and loaded once it is, and says what that rests on', () => {
    const q = own(fd(prioritised(fixture())), '2 Mbit/s');
    expect(timingPaths(q)[0].bound.status).toBe('bounded');
    expect(timingPaths(q)[0].wire.map((w) => w.bitRate)).toEqual([500_000, 2_000_000]);
    const [now, was] = [q, prioritised(fixture())].map((p) => busLoad(p, can(p)).pct);
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThan(was);
    expect(assumptions(q).join()).toMatch(/ISO CAN FD/);
  });
});

describe('load that cannot be judged (#36)', () => {
  const sent = (rateHz?: number) => {
    const p = sampleProject();
    p.signals.forEach((s) => delete s.latencyMs);
    if (rateHz) p.realizations.filter((r) => r.bus === 'CAN-A').forEach((r) => r.frames.forEach((x) => (x.rateHz = rateHz)));
    return p;
  };
  const about = (p: Project) => { const r = runChecks(p); return { ...r, found: r.findings.filter((x) => x.rule === 'bus-load'), open: r.unassessed.filter((u) => u.item === 'CAN-A' && /not judged/.test(u.text)) }; };

  it('above 100% is an error with no limit, and with a limit above 100', () => {
    const p = sent(2000);
    delete can(p).loadLimitPct;
    expect(busLoad(p, can(p))).toMatchObject({ over: true, text: '254.0%' });
    const r = about(p);
    expect(r.found).toHaveLength(1);
    expect(r.found[0]).toMatchObject({ level: 'Error', item: 'CAN-A', actual: '254.0%', expected: '100% or less' });
    expect(r.found[0].text).not.toMatch(/undefined/);
    expect(r.passing).not.toContain(RULE);
    can(p).loadLimitPct = 300;
    expect(about(p).found).toHaveLength(1);
  });
  it('no limit: says so with the load, and does not pass', () => {
    const p = sent();
    delete can(p).loadLimitPct;
    const r = about(p);
    expect(r.found).toEqual([]);
    expect(r.open.map((u) => u.text)).toEqual(['CAN-A has no load limit, so its load of 9.8% is not judged.']);
    expect(r.open[0]).toMatchObject({ where: 'buses', param: 'CAN-A' });
    expect(r.passing).not.toContain(RULE);
  });
  it.each([undefined, 0])('bit rate %s: says so, and does not pass', (bitRate) => {
    const p = sent();
    can(p).bitRate = bitRate;
    const r = about(p);
    expect(r.open.map((u) => u.text)).toEqual(['CAN-A has no bit rate, so its load is not judged.']);
    expect(r.passing).not.toContain(RULE);
  });
  it('a bus that carries nothing, and a discrete bus, are not reported', () => {
    const p = sent();
    const idle = p.buses.find((b) => b.name === 'RS422-M1')!;
    delete idle.loadLimitPct;
    delete idle.bitRate;
    p.realizations.push({ id: 'D', messageId: p.messages[0].id, bus: 'DISC-J4', title: '', frames: [{ id: 'D-F1', rateHz: 1, payloadBytes: 1 }] });
    const r = runChecks(p);
    expect(r.passing).toContain(RULE);
    expect(r.unassessed.filter((u) => /not judged/.test(u.text))).toEqual([]);
  });
});

describe('messages about a bus without a load limit', () => {
  it('never name a limit that is not there', () => {
    expect(limitText({}, { ceilingPct: 100 })).toBe('what the bus can carry');
    expect(limitText({ loadLimitPct: 300 }, { ceilingPct: 100 })).toBe('what the bus can carry');
    expect(limitText({ loadLimitPct: 50 }, { ceilingPct: 50 })).toBe('its 50% load limit');
  });
});
