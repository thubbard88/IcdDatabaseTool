import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/webview/model/sample';
import type { Bus } from '../src/webview/model/types';
import { busLoad, frameBits } from '../src/webview/lib/busLoad';

const p = sampleProject();
const bus = (n: string) => p.buses.find((b) => b.name === n)!;
const load = (n: string) => busLoad(p, bus(n));

describe('frameBits', () => {
  it('CAN worst case', () => {
    expect(frameBits(bus('CAN-A'), { id: 'f', rateHz: 1, payloadBytes: 8 })).toBe(135);
    expect(frameBits(bus('CAN-A'), { id: 'f', rateHz: 1, payloadBytes: 4 })).toBe(95);
    expect(frameBits(bus('CAN-A'), { id: 'f', rateHz: 1, payloadBytes: 0 })).toBe(47 + 8);
    expect(frameBits(bus('CAN-A'), { id: 'f', rateHz: 1 })).toBe(55);
  });
  it('ARINC 429 is 36 bit times regardless of payload', () => {
    expect(frameBits(bus('A429-TX3'), { id: 'f', rateHz: 1 })).toBe(36);
  });
  it('Ethernet: 64-byte payload is 130 bytes on wire', () => {
    expect(frameBits(bus('ETH-AV1'), { id: 'f', rateHz: 1, payloadBytes: 64 })).toBe(130 * 8);
  });
  it('RS-422 is 10 bits per byte', () => {
    expect(frameBits(bus('RS422-M1'), { id: 'f', rateHz: 1, payloadBytes: 15 })).toBe(150);
  });
  it('Discrete has no frames', () => {
    expect(frameBits(bus('DISC-J4'), { id: 'f', rateHz: 1, payloadBytes: 5 })).toBe(0);
  });
});

describe('CAN-A load', () => {
  const l = load('CAN-A');
  it('totals 49.2 kbit/s of 500 = 9.8%', () => {
    expect(l.bitsPerSecond).toBe(49150);
    expect(l.pct).toBeCloseTo(9.83, 2);
    expect(l.text).toBe('9.8%');
    expect(l.over).toBe(false);
    expect(l.detail).toBe('49.2 of 500 kbit/s, worst-case bit stuffing');
    expect(l.basis).toBe('5 messages from 3 publishers');
  });
  it('row percentages', () => {
    const by = Object.fromEntries(l.rows.map((r) => [r.message.name, r.pct.toFixed(2)]));
    expect(by).toEqual({
      AirData_Status: '1.35', AirData_Rates: '2.70', FCC_ModeCmd: '0.38', SurfacePos_Left: '2.70', SurfacePos_Right: '2.70',
    });
  });
  it('row labels', () => {
    const r = l.rows.find((x) => x.message.name === 'FCC_ModeCmd')!;
    expect(r.publisher).toBe('FCC-A');
    expect(r.rate).toBe('20 Hz');
    expect(r.wire).toBe('4 bytes, 95 bits');
    expect(l.rows[0].wire).toBe('8 bytes, 135 bits');
  });
});

describe('other buses', () => {
  it('A429-TX3: 130 words/s x 36 = 4.68%', () => {
    const l = load('A429-TX3');
    expect(l.bitsPerSecond).toBe(130 * 36);
    expect(l.pct).toBeCloseTo(4.68, 5);
    expect(l.text).toBe('4.7%');
    expect(l.detail).toBe('130 words/s × 36 bit times of 100 kbit/s');
    expect(l.basis).toBe('1 message, 4 labels');
    expect(l.rows[0].rate).toBe('5 to 50 Hz by label');
    expect(l.rows[0].wire).toBe('4 labels, 32 bits each');
  });
  it('ETH-AV1: 64-byte payload, 130 on wire, 0.01%, "under 0.1%"', () => {
    const l = load('ETH-AV1');
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0].wire).toBe('64-byte payload, 130 on wire');
    expect(l.pct).toBeCloseTo(0.0104, 4);
    expect(l.pct.toFixed(2)).toBe('0.01');
    expect(l.text).toBe('under 0.1%');
    expect(l.over).toBe(false);
  });
  it('RS422-M1: 0%, no messages', () => {
    const l = load('RS422-M1');
    expect(l.pct).toBe(0);
    expect(l.text).toBe('0%');
    expect(l.basis).toBe('No messages');
    expect(l.rows).toEqual([]);
    expect(l.detail).toBe('of 11 520 bytes/s at 10 bit times per byte');
  });
  it('Discrete bus has no bit rate: zero load', () => {
    const l = load('DISC-J4');
    expect(l.pct).toBe(0);
    expect(l.over).toBe(false);
    expect(l.text).toBe('0%');
  });
});

describe('edge cases', () => {
  it('over the limit', () => {
    const q = sampleProject();
    q.buses[0].loadLimitPct = 5;
    const l = busLoad(q, q.buses[0]);
    expect(l.over).toBe(true);
    q.buses[0].loadLimitPct = 9.82;
    expect(busLoad(q, q.buses[0]).over).toBe(true);
    q.buses[0].loadLimitPct = undefined;
    expect(busLoad(q, q.buses[0]).over).toBe(false);
  });
  it('heavily overloaded bus', () => {
    const q = sampleProject();
    q.realizations[0].frames[0].rateHz = 5000;
    const l = busLoad(q, q.buses[0]);
    expect(l.pct).toBeGreaterThan(100);
    expect(l.over).toBe(true);
  });
  it('message with no publisher shows None', () => {
    const q = sampleProject();
    q.roles['ICD-MSG-0150'] = {};
    const r = busLoad(q, q.buses[0]).rows.find((x) => x.message.name === 'FCC_ModeCmd')!;
    expect(r.publisher).toBe('None');
  });
  it('names every publisher, so that a second one never hides the first', () => {
    const q = sampleProject();
    // ADC-1 comes first in the project, and FCC-A is the publisher that belongs there.
    q.roles['ICD-MSG-0150'] = { ...q.roles['ICD-MSG-0150'], 'ADC-1': 'P' };
    const l = busLoad(q, q.buses[0]);
    expect(l.rows.find((x) => x.message.name === 'FCC_ModeCmd')!.publisher).toBe('ADC-1 and FCC-A');
    expect(l.basis).toBe('5 messages from 3 publishers');
  });
  it('does not count a missing publisher as one', () => {
    const q = sampleProject();
    for (const m of ['ICD-MSG-0150', 'ICD-MSG-0161', 'ICD-MSG-0162']) q.roles[m] = {};
    expect(busLoad(q, q.buses[0]).basis).toBe('5 messages from 1 publisher');
  });
  it('realization whose message is missing is skipped', () => {
    const q = sampleProject();
    q.messages = q.messages.filter((m) => m.id !== 'ICD-MSG-0150');
    expect(busLoad(q, q.buses[0]).rows).toHaveLength(4);
  });
  it('empty project and bus with no bit rate', () => {
    const q = sampleProject();
    q.realizations = [];
    const l = busLoad(q, q.buses[0]);
    expect(l.bitsPerSecond).toBe(0);
    expect(l.rows).toEqual([]);
    const noRate: Bus = { ...q.buses[0], bitRate: undefined };
    expect(busLoad(sampleProject(), noRate).pct).toBe(0);
  });
  it('example realizations are ignored', () => {
    const q = sampleProject();
    q.realizations.forEach((r) => { if (r.example) r.frames[0].rateHz = 1e6; });
    expect(busLoad(q, q.buses[2]).pct).toBeCloseTo(0.0104, 4);
  });
});
