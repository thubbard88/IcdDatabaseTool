import { describe, expect, it } from 'vitest';
import { FD_SIZES, fdBits } from '../src/webview/lib/protocols/canFd';
import { flexrayBits, leastSlotMs, parseSlotAddress } from '../src/webview/lib/protocols/flexray';
import {
  addressCode, addressesClash, addressProblem, emptyLayout, loadOf, loadText, notAssessed, packing, payloadLimit, payloadProblem, sendMs, settingProblem, wireBits, wireParts, type Answer,
} from '../src/webview/lib/protocols';
import { busBounds } from '../src/webview/lib/busBound';
import { busLoad } from '../src/webview/lib/busLoad';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus, Frame } from '../src/webview/model/types';

/** CAN FD and FlexRay against their published figures (#46). */

const value = <T>(a: Answer<T>): T => { if (a.status !== 'known') throw new Error(`${a.status}: ${a.reason}`); return a.value; };
const newBus = (protocol: string, ...changes: [string, string][]): Bus =>
  changes.reduce((p, [l, v]) => setBusSetting(p, 'B-1', l, v), addBus(sampleProject(), 'B-1', protocol)).buses.find((b) => b.name === 'B-1')!;
const bounds = (bus: Bus, frames: Frame[]) => { const p = sampleProject(); return busBounds({ ...p, buses: [bus], realizations: [{ id: 'R', messageId: p.messages[0].id, bus: bus.name, title: '', frames }] }, bus); };
const frame = (id: string, address?: string, more: Partial<Frame> = {}): Frame => ({ id, address, rateHz: 10, payloadBytes: 8, ...more });

/**
 * Longest time any frame can take, by trying both levels for every bit that is free. Bits the format fixes are fixed.
 * One bit at the bit rate costs `slow`, one at the data bit rate costs 1. This knows the stuffing rule and nothing of
 * the formula it checks.
 */
function searched(bytes: number, extended: boolean, slow: number): number {
  const free = (n: number) => Array<undefined>(n).fill(undefined);
  const code = FD_SIZES.indexOf(bytes);
  const head = [0, ...free(11), ...(extended ? [1, 1, ...free(18), 0] : [0, 0]), 1, 0, 1];
  const body = [undefined, ...[8, 4, 2, 1].map((b) => (code & b ? 1 : 0)), ...free(8 * bytes)];
  const bits = [...head, ...body];
  // Longest time so far, by the level of the last bit sent and how many like it came in a row.
  let best = new Map<string, number>([['1,0', 0]]);
  bits.forEach((fixed, i) => {
    const next = new Map<string, number>();
    const cost = i < head.length ? slow : 1;
    for (const [state, time] of best) for (const bit of fixed === undefined ? [0, 1] : [fixed]) {
      const [level, run] = state.split(',').map(Number);
      const count = bit === level ? run + 1 : 1;
      // The stuff bit after BRS already goes at the data bit rate, and after the last data bit a fixed one takes its place.
      const [key, t] = count < 5 ? [`${bit},${count}`, time + cost]
        : [`${1 - bit},1`, time + cost + (i === bits.length - 1 ? 0 : i === head.length - 1 ? 1 : cost)];
      if (t > (next.get(key) ?? -1)) next.set(key, t);
    }
    best = next;
  });
  const crc = 4 + (bytes <= 16 ? 17 + 6 : 21 + 7) + 1;
  return Math.max(...best.values()) + crc + 13 * slow;
}

describe('CAN FD frame length', () => {
  it.each(FD_SIZES)('%i bytes: the published worst case', (n) => {
    // Ikumapayi et al., equation 17.
    expect(fdBits(n, false)).toEqual({ nominal: 33, data: (n <= 16 ? 35 : 40) + 10 * n });
    expect(fdBits(n, true)).toEqual({ nominal: 57, data: (n <= 16 ? 34 : 39) + 10 * n });
  });
  it.each(FD_SIZES)('%i bytes: against the older formula and the Linux one', (n) => {
    // Bordoloi and Samii (RTSS 2014), equation 2. It is for the format before ISO: no 4-bit stuff count, and 4 or 5
    // fixed stuff bits in place of 6 or 7. It also counts one ACK bit, and one stuff bit fewer after BRS.
    const old = { nominal: 32, data: 28 + (n > 16 ? 5 : 0) + 10 * n };
    expect(fdBits(n, false).nominal - old.nominal).toBe(1);
    expect(fdBits(n, false).data - old.data).toBe(4 + 2 + 1);
    // can_fd_frame_bits in include/linux/can/length.h, stuffing and intermission included. It counts one ACK bit, and
    // for 29-bit identifiers a stuff bit after the last data bit, which is never sent.
    const linux = (header: number) => { const s = header + 8 * n; return s + Math.floor((s - 1) / 4) + (n <= 16 ? 28 : 33) + 9 + 3; };
    const sum = (x: { nominal: number; data: number }) => x.nominal + x.data;
    expect(sum(fdBits(n, false))).toBe(linux(22) + 1);
    expect(sum(fdBits(n, true))).toBe(linux(41) + 1 - 1);
  });
  it('is never shorter than the longest frame found by search, and close to it', () => {
    const over: number[] = [];
    for (const n of FD_SIZES) for (const extended of [false, true]) for (const slow of [1, 2, 4, 10, 16]) {
      const { nominal, data } = fdBits(n, extended);
      const gap = nominal * slow + data - searched(n, extended, slow);
      expect(gap).toBeGreaterThanOrEqual(0);
      over.push(gap / slow);
    }
    // Bits the format fixes break up the worst pattern, so the formula is up to three bits long.
    expect(Math.max(...over)).toBeLessThanOrEqual(3);
  });
});

describe('a CAN FD bus', () => {
  const bus = newBus('CAN FD');
  it('sends the two parts at their own rates', () => {
    expect(bus.kind).toBe('CAN FD, 500 kbit/s, data at 2 Mbit/s');
    const long = frame('f', '0x10', { payloadBytes: 64 });
    // 33 bits at 2 µs and 680 at 0.5 µs.
    expect(sendMs(bus, [long])).toBeCloseTo(0.066 + 0.34);
    expect(value(wireParts(bus, long)).map((p) => [p.bits, p.bitRate])).toEqual([[33, 500_000], [680, 2_000_000]]);
    expect(value(loadOf(bus, [frame('f', '0x10', { payloadBytes: 64, rateHz: 100 })])).pct).toBeCloseTo(4.06);
  });
  it('is faster with a faster data rate, and longer with 29-bit identifiers', () => {
    const ms = (b: Bus, address?: string) => sendMs(b, [frame('f', address)]);
    expect(ms(newBus('CAN FD', ['Data bit rate', '5 Mbit/s']))).toBeLessThan(ms(bus));
    expect(ms(newBus('CAN FD', ['Identifier length', '29-bit']))).toBeCloseTo(57 * 0.002 + 114 * 0.0005);
    expect(ms(bus, '0x800')).toBeCloseTo(57 * 0.002 + 114 * 0.0005);
  });
  it('holds one payload limit for checks, packing and load', () => {
    const limit = value(payloadLimit(bus)).bytes;
    const p = value(packing(bus));
    expect(p.capacityBits / 8).toBe(limit);
    expect([p.payloadFor(limit), p.payloadFor(limit + 1)]).toEqual([limit, undefined]);
    expect(wireParts(bus, frame('f', '1', { payloadBytes: limit })).status).toBe('known');
    expect(wireParts(bus, frame('f', '1', { payloadBytes: limit + 1 })).status).toBe('unassessed');
    expect(payloadProblem(bus, limit + 1)).toBe('Payload is 65 bytes, but CAN FD carries at most 64.');
  });
  it('sends only the legal lengths', () => {
    expect(payloadProblem(bus, 13)).toBe('Payload is 13 bytes, which is not a CAN FD length.');
    expect(FD_SIZES.map((n) => payloadProblem(bus, n))).toEqual(FD_SIZES.map(() => undefined));
    expect(value(packing(bus)).payloadFor(13)).toBe(16);
    expect(wireBits(bus, frame('f', '1', { payloadBytes: 13 }))).toBe(wireBits(bus, frame('f', '1', { payloadBytes: 16 })));
  });
  it('bounds the delay by priority, with both rates in it', () => {
    const [hi, lo] = [frame('hi', '0x10', { payloadBytes: 8 }), frame('lo', '0x20', { payloadBytes: 64 })];
    const ms = (f: Frame) => sendMs(bus, [f]);
    const b = bounds(bus, [hi, lo]);
    // Each waits for the other once: the higher for a frame already being sent, the lower for one going first.
    expect(b.get('hi')).toEqual({ status: 'bounded', ms: expect.closeTo(ms(hi) + ms(lo), 9) });
    expect(b.get('lo')).toEqual({ status: 'bounded', ms: expect.closeTo(ms(hi) + ms(lo), 9) });
  });
  it.each([['Data bit rate', 'fast', /cannot be read/], ['Data bit rate', 'Not set', /not set/], ['Data bit rate', '250 kbit/s', /below/], ['Frame format', 'Bosch', /Frame format/], ['Bit rate', 'fast', /cannot be read/]] as [string, string, RegExp][])('%s "%s" is not worked with', (label, text, why) => {
    const b = newBus('CAN FD', [label, text]);
    expect(notAssessed(b)).toMatch(why);
    expect(loadOf(b, []).status).toBe('unassessed');
    expect(bounds(b, [frame('f', '1')]).get('f')).toMatchObject({ status: 'unknown', reason: expect.stringMatching(why) });
  });
});

describe('FlexRay frame length and slot', () => {
  it('matches table B-12 of the specification', () => {
    // Shortest and longest static frame at 2.5, 5 and 10 Mbit/s.
    expect([3, 4, 6].map((start) => flexrayBits(0, start))).toEqual([86, 87, 89]);
    expect([5, 8, 15].map((start) => flexrayBits(127, start))).toEqual([2628, 2631, 2638]);
  });
  it('never asks for more than constraint 15 does', () => {
    // 10 Mbit/s, 6 µs macroticks, action point 1: the table gives 4 macroticks. At 1 µs the same frame needs 13.
    expect(leastSlotMs(0, 10_000_000)).toBeLessThanOrEqual(0.013);
    expect(leastSlotMs(0, 10_000_000)).toBeGreaterThan(0.012);
    expect(leastSlotMs(0, 2_500_000)).toBeLessThanOrEqual(9 * 0.006);
    expect(leastSlotMs(16, 10_000_000)).toBeCloseTo(0.0441, 4);
  });
});

describe('a FlexRay bus', () => {
  const bus = newBus('FlexRay');
  it('starts with a schedule that works', () => {
    expect(bus.kind).toBe('FlexRay, 10 Mbit/s, 5 ms cycle');
    expect(notAssessed(bus)).toBeUndefined();
  });
  it.each([
    ['12, 3/8, A', undefined], ['12,0/1,A and B', undefined], ['60, 63/64, AB', undefined], ['61, 0/1, A', /above the last static slot, 60/], ['0, 0/1, A', /cannot be read/], ['12', /cannot be read/],
    ['12, 0/1', /cannot be read/], ['12, 8/8, A', /must be below/], ['12, 0/3, A', /not every 3/], ['12, 0/5, A', /not every 5/], ['12, 0/1, C', /cannot be read/], ['', /No slot has been chosen/],
  ])('address "%s"', (text, why) => {
    const problem = value(addressProblem(bus, text));
    if (why) expect(problem).toMatch(why); else expect(problem).toBeUndefined();
  });
  it('knows its channels, and the slot is the number in the header', () => {
    expect(value(addressProblem(newBus('FlexRay', ['Channels', 'A']), '12, 0/1, B'))).toBe('B-1 has no channel B.');
    expect(addressCode(bus, '12, 3/8, A')).toBe('12');
    expect(parseSlotAddress('12, 3/8, b')).toEqual({ slot: 12, base: 3, repetition: 8, channels: ['B'] });
  });
  it.each([
    ['12, 0/1, A', '12, 3/8, A', true], ['12, 0/2, A', '12, 1/2, A', false], ['12, 1/2, A', '12, 3/8, AB', true], ['12, 0/2, A', '12, 3/8, A', false], ['12, 0/1, A', '12, 0/1, B', false], ['12, 0/1, A', '13, 0/1, A', false],
  ])('%s and %s share a slot: %s', (a, b, same) => {
    expect(addressesClash(bus, a, b)).toBe(same);
    // The same, by going through all 64 cycles.
    const sends = (t: string) => { const x = parseSlotAddress(t)!; return Array.from({ length: 64 }, (_, i) => i).filter((c) => c % x.repetition === x.base).flatMap((c) => x.channels.map((ch) => `${x.slot} ${c} ${ch}`)); };
    expect(sends(a).some((x) => sends(b).includes(x))).toBe(same);
  });
  it('carries whole words up to the length of its slots', () => {
    expect(value(payloadLimit(bus)).bytes).toBe(32);
    expect(payloadProblem(bus, 33)).toBe('Payload is 33 bytes, but a static slot of 16 words carries at most 32.');
    expect(payloadProblem(bus, 7)).toBe('Payload is 7 bytes, which is not a whole number of two-byte words.');
    const p = value(packing(bus));
    expect([p.capacityBits, p.payloadFor(1), p.payloadFor(7), p.payloadFor(32), p.payloadFor(33)]).toEqual([256, 2, 8, 32, undefined]);
    expect(value(emptyLayout(bus, 8))).toMatchObject({ unit: 'bit', total: 64, major: 16 });
  });
  it('sends every static frame at full length', () => {
    // 15 start, 1, 80, 320 and 2 bits, then 11 idle, at 10 Mbit/s.
    const f = frame('f', '1, 0/1, A', { payloadBytes: 2 });
    expect(wireBits(bus, f)).toBe(429);
    expect(sendMs(bus, [f])).toBeCloseTo(0.0429);
  });
  it('counts slots in use on the busier channel, whatever the rate of the data', () => {
    const frames = [frame('a', '1, 0/1, A'), frame('b', '2, 0/2, AB'), frame('c', '3, 1/4, B')];
    const l = value(loadOf(bus, frames));
    expect(l.pct).toBeCloseTo((1.5 / 60) * 100);
    expect(l.framesPerSecond).toBeCloseTo(300);
    expect(loadText('FlexRay')!.total(bus, l)).toBe('1.5 of 60 static slots a cycle, on the busier channel');
    // A frame with no slot takes none. It is reported as understating the load.
    expect(value(loadOf(bus, [...frames, frame('d')])).pct).toBeCloseTo(l.pct);
    const p = sampleProject();
    expect(busLoad({ ...p, realizations: [{ id: 'R', messageId: p.messages[0].id, bus: 'B-1', title: '', frames: [...frames, frame('d')] }] }, bus).understated).toBe('R has a frame with no usable slot');
  });
  it('takes the delay bound from the schedule', () => {
    const b = bounds(bus, [frame('every', '1, 0/1, A', { rateHz: 200 }), frame('fourth', '60, 3/4, A', { rateHz: 50 }), frame('late', '3, 0/1, A', { jitterMs: 1 })]);
    // One repetition of the 5 ms cycle and the 50 µs slot. Other frames do not matter.
    expect(b.get('every')).toEqual({ status: 'bounded', ms: expect.closeTo(5.05) });
    expect(b.get('fourth')).toEqual({ status: 'bounded', ms: expect.closeTo(20.05) });
    expect(b.get('late')).toEqual({ status: 'bounded', ms: expect.closeTo(6.05) });
  });
  it('the bound holds for every moment a frame can be queued', () => {
    // The schedule played through all 64 cycles.
    for (const [text, ms] of [['1, 0/1, A', 5.05], ['60, 3/4, A', 20.05], ['7, 5/16, B', 80.05]] as [string, number][]) {
      const { slot, base, repetition } = parseSlotAddress(text)!;
      const starts = Array.from({ length: 128 }, (_, c) => c).filter((c) => c % 64 % repetition === base).map((c) => c * 5 + (slot - 1) * 0.05);
      let worst = 0;
      for (let queued = 0; queued < 320; queued += 0.0125) worst = Math.max(worst, starts.find((s) => s >= queued - 1e-9)! + 0.05 - queued);
      const bound = bounds(bus, [frame('f', text, { rateHz: 1 })]).get('f')!;
      expect(bound).toEqual({ status: 'bounded', ms: expect.closeTo(ms) });
      expect(worst).toBeLessThanOrEqual(ms);
      expect(worst).toBeGreaterThan(ms - 0.02);
    }
  });
  it('gives no bound without a slot of its own, or when data is queued faster than it is sent', () => {
    const b = bounds(bus, [frame('a', '1, 0/2, A'), frame('b', '1, 0/1, A'), frame('none'), frame('bad', '99, 0/1, A'), frame('fast', '5, 0/2, A', { rateHz: 200 })]);
    expect(['a', 'b', 'none', 'bad', 'fast'].map((id) => b.get(id)!.status)).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'overload']);
  });
  it.each([
    ['Cycle time', '20 ms', /Cycle time/], ['Cycle time', '5', /Cycle time/], ['Static slots', 'many', /Static slots/], ['Static slots', '200', /longer than its cycle/], ['Static slot length', '40 µs', /too short for 16 words/],
    ['Payload length', '128 words', /Payload length/], ['Channels', 'C', /Channels/], ['Bit rate', '8 Mbit/s', /Bit rate/],
  ])('%s "%s" is not worked with', (label, text, why) => {
    const b = newBus('FlexRay', [label, text]);
    expect(loadOf(b, [frame('f', '1, 0/1, A')])).toMatchObject({ status: 'unassessed', reason: expect.stringMatching(why) });
    expect(notAssessed(b)).toMatch(why);
    expect(bounds(b, [frame('f', '1, 0/1, A')]).get('f')!.status).toBe('unknown');
  });
  it('asks for what it can read', () => {
    expect(settingProblem(bus, 'Cycle time', '5')).toMatch(/for example 5 ms/);
    for (const [label, text] of bus.settings) expect(settingProblem(bus, label, text)).toBeUndefined();
    expect(value(payloadLimit(newBus('FlexRay', ['Payload length', '16 bytes']))).bytes).toBe(16);
  });
});
