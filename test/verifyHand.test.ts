import { describe, expect, it } from 'vitest';
import { errorBudget } from '../src/webview/lib/analogBudget';
import { analogDelay } from '../src/webview/lib/analogDelay';
import { analogItems } from '../src/webview/lib/analog';
import { addBus, setBusSetting } from '../src/webview/lib/busEdit';
import { busLoad } from '../src/webview/lib/busLoad';
import { flexrayBits, leastSlotMs } from '../src/webview/lib/protocols/flexray';
import { busCycleMs } from '../src/webview/lib/timing';
import { sampleProject } from '../src/webview/model/sample';
import type { Frame, Project } from '../src/webview/model/types';
import { A, analogProject, channelA, surfaceSignal } from './analogFixture';

/**
 * Cases worked by hand (#180). Every expected figure is arithmetic written out here from the inputs and from the layout
 * of a frame, and none was taken from the workbench. See docs/analysis.md.
 */

/** A new bus named B-1, with these frames, each on a message of its own. */
function on(protocol: string, frames: Frame[], settings: [string, string][] = []) {
  const p = settings.reduce((q, [l, v]) => setBusSetting(q, 'B-1', l, v), addBus(sampleProject(), 'B-1', protocol));
  const q = { ...p, realizations: frames.map((f, i) => ({ id: `R-${i}`, messageId: p.messages[i].id, bus: 'B-1', title: '', frames: [f] })) } as Project;
  return { p: q, bus: q.buses.find((b) => b.name === 'B-1')! };
}
const frame = (id: string, rateHz: number, payloadBytes: number, address?: string): Frame => ({ id, rateHz, payloadBytes, ...(address ? { address } : {}) });

describe('bus load', () => {
  it('ARINC 429: two words of 32 bits and a 4 bit gap at 100 kbit/s', () => {
    const { p, bus } = on('ARINC 429', [frame('a', 50, 4, '0201'), frame('b', 100, 4, '0202')]);
    expect(busLoad(p, bus).pct).toBeCloseTo(((36 * 50 + 36 * 100) / 100_000) * 100, 9); // 5.4 %
  });
  it('Ethernet: 100 bytes in UDP over IPv4, 1000 times a second at 100 Mbit/s', () => {
    // 100 + 8 UDP + 20 IP = 128. With 14 of header and 4 of check sum 146, with 8 of preamble and 12 of gap 166 bytes.
    const { p, bus } = on('Ethernet', [frame('a', 1000, 100)], [['VLAN', 'None']]);
    expect(busLoad(p, bus).pct).toBeCloseTo(((166 * 8 * 1000) / 100_000_000) * 100, 9); // 1.328 %
  });
  it('RS-422: 33 bytes of 1 start, 8 data and 1 stop bit, 50 times a second at 115.2 kbit/s', () => {
    const { p, bus } = on('RS-422', [frame('a', 50, 33)], [['Data bits', '8'], ['Parity', 'None'], ['Stop bits', '1']]);
    expect(busLoad(p, bus).pct).toBeCloseTo(((33 * 10 * 50) / 115_200) * 100, 9); // 14.32 %
  });
  it('FlexRay: the share of the static slots in use on the busier channel', () => {
    // Of 60 slots, channel A has one every cycle and one every second cycle, channel B one every fourth.
    const { p, bus } = on('FlexRay', [frame('a', 200, 16, '1, 0/1, A'), frame('b', 100, 16, '2, 0/2, A'), frame('c', 50, 16, '3, 1/4, B')]);
    expect(busLoad(p, bus).pct).toBeCloseTo((1.5 / 60) * 100, 9); // 2.5 %
  });
});

describe('the estimate where a bus records no order', () => {
  it('is every frame on the bus once: three ARINC 429 words of 0.36 ms', () => {
    const { p, bus } = on('ARINC 429', [frame('a', 50, 4, '0201'), frame('b', 100, 4, '0202'), frame('c', 10, 4, '0203')]);
    expect(busCycleMs(p, bus)).toBeCloseTo(3 * 0.36, 9);
  });
});

describe('a FlexRay frame', () => {
  // Start sequence, 1 bit of frame start, then 10 bits for every byte (2 of byte start and 8 of data):
  // 5 bytes of header, 2 for each payload word and 3 of check sum. Then 2 bits of frame end.
  const bits = (words: number, start: number) => start + 1 + 10 * (5 + 2 * words + 3) + 2;
  it.each([[0, 3, 86], [16, 3, 406], [16, 15, 418], [127, 15, 2638]])('of %i words with a start sequence of %i bits is %i bits', (words, start, total) => {
    expect(bits(words, start)).toBe(total);
    expect(flexrayBits(words, start)).toBe(total);
  });
  it('needs a slot that holds it and the 11 idle bits after it', () => {
    // 16 words at 10 Mbit/s: at least 406 + 11 bits of 0.1 µs. The margins for clocks and action points come on top.
    expect(leastSlotMs(16, 10_000_000)).toBeGreaterThanOrEqual(((406 + 11) * 0.1) / 1000);
  });
});

describe('an analog input, example A', () => {
  // Sensor: 0.5 to 4.5 V, so full scale is 4 V. Input: 0 to 5 V, 12 bits. Temperatures 65 °C at most from 25 °C.
  const lsb = 5 / 4096;
  const drift = (ppm: number, fullScale: number) => ppm * 1e-6 * fullScale * 65;
  const volts = [
    0.010, 0.0025 * 4, 0.001 * 4, 3 * 0.0002, drift(20, 4), drift(30, 4), // sensor: offset, gain, linearity, noise, drifts
    (4.5 * (100 + 2)) / (100 + 2 + 1e6), // loading of 100 ohm and 2 ohm of cable by 1 Mohm, at the top of the signal
    2 * lsb, 0.001 * 5, lsb, 0.0005 * 5, 3 * 0.5 * lsb, lsb / 2, drift(5, 5), drift(10, 5), drift(10, 5), // converter
  ];
  it('has a worst case that is the sum, a root sum of squares, and 15 degrees for each volt', () => {
    const c = channelA();
    const b = errorBudget(c, c.receivers[0], surfaceSignal);
    expect(b.worst.elec).toBeCloseTo(volts.reduce((n, v) => n + v, 0), 12);
    expect(b.rss.elec).toBeCloseTo(Math.hypot(...volts), 12);
    expect(b.worst.eng).toBeCloseTo(15 * volts.reduce((n, v) => n + v, 0), 9); // 60 deg over 4 V: 0.897 deg, over 0.5
    expect(b.result).toBe('over');
  });
  it('has a delay that is the sum of the figures, with half or all of a period for each wait', () => {
    const item = analogItems(analogProject()).find((x) => x.channel.id === A)!;
    const d = analogDelay(analogProject(), item, item.channel.receivers[0]);
    // Specified 20, first order filter at 50 Hz, multiplexer, acquisition, conversion and transfer. Sampled at 1000 Hz, read at 200 Hz.
    const fixed = 20 + 1000 / (2 * Math.PI * 50) + 0.01 + 0.002 + 0.01 + 0.05;
    expect(d.nominalMs).toBeCloseTo(fixed + 0.5 + 2.5, 9);
    expect(d.worstMs).toBeCloseTo(fixed + 1 + 5, 9);
    expect(d.marginMs).toBeCloseTo(40 - fixed - 6, 9);
  });
});
