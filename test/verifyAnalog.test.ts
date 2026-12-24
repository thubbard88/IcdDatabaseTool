import { describe, expect, it } from 'vitest';
import { codesOf } from '../src/webview/lib/analog';
import { errorBudget } from '../src/webview/lib/analogBudget';
import { analogChecks } from '../src/webview/lib/analogChecks';
import { deliveriesOf } from '../src/webview/lib/delivered';
import type { AnalogChannel, Signal } from '../src/webview/model/types';
import { analogProject, channelA, surfaceSignal } from './analogFixture';
import { convert, rootSum, worstSum } from './reference/signals';

/** Analog error budgets against a converter worked out on its own (#180). See docs/analysis.md. */
const quantizationOf = (c: AnalogChannel, s: Signal) => errorBudget(c, c.receivers[0], s).terms.find((t) => t.key === 'quantization' && t.end === 'receiver')!;

/** Largest error seen over every value the signal reaches, half codes included. */
function seen(c: AnalogChannel, low: number, high: number) {
  const { range, converter } = c.receivers[0];
  const steps = 2 ** (converter!.bits + 3);
  let most = 0;
  for (let i = 0; i <= steps; i++) { const x = low + ((high - low) * i) / steps; most = Math.max(most, Math.abs(convert(x, range!.low, range!.high, converter!.bits) - x)); }
  return most;
}

describe('quantization in the error budget', () => {
  // The electrical ends of the signal on a 0 to 5 V, 12-bit input: inside it, a quarter LSB below the top, and at the top.
  const lsb = 5 / 4096;
  it.each([[0.5, 4.5, 0.5], [0, 5 - lsb, 0.5], [0, 5 - lsb / 4, 0.75], [0, 5, 1]])('from %f to %f V is off by up to %f LSB', (low, high, share) => {
    for (const falling of [false, true]) {
      const c = channelA();
      c.scaling = { ...c.scaling!, elecLow: falling ? high : low, elecHigh: falling ? low : high };
      const term = quantizationOf(c, surfaceSignal);
      expect(term.elec! / lsb).toBeCloseTo(share, 6);
      expect(seen(c, low, high)).toBeLessThanOrEqual(term.elec! + 1e-12);
      expect(seen(c, low, high)).toBeGreaterThan(term.elec! - lsb / 100);
      expect(term.entered).toBe(share > 0.5 ? 'up to one LSB, at the top of the range' : 'half an LSB');
    }
  });
  it('takes a whole LSB where the signal does not say how far it goes', () => {
    const c = channelA();
    expect(quantizationOf(c, { ...surfaceSignal, max: undefined }).elec).toBeCloseTo(codesOf(c.receivers[0])!.lsb, 12);
  });
  it('is enough to fail an accuracy that half an LSB would pass', () => {
    const c = channelA();
    c.scaling = { ...c.scaling!, elecLow: 0, elecHigh: 5 };
    const { worst } = errorBudget(c, c.receivers[0], surfaceSignal);
    const accuracy = worst.eng! - (lsb / 4) * (60 / 5);
    expect(errorBudget(c, c.receivers[0], { ...surfaceSignal, accuracy }).result).toBe('over');
    expect(errorBudget(c, c.receivers[0], { ...surfaceSignal, accuracy: worst.eng! }).result).toBe('pass');
  });
  it('the worst case is the plain sum of the terms', () => {
    const b = errorBudget(channelA(), channelA().receivers[0], surfaceSignal);
    expect(b.worst.elec).toBeCloseTo(worstSum(b.terms.map((t) => t.elec!)), 12);
    expect(b.rss.elec).toBeCloseTo(rootSum(b.terms.map((t) => t.elec!)), 12);
  });
});

describe('an accuracy that rests on a figure that is not a datasheet limit', () => {
  it.each(['assumed', 'measured'] as const)('is an estimate and no pass: %s', (basis) => {
    const p = analogProject();
    const channel = p.realizations.flatMap((r) => r.channels ?? []).find((c) => c.signalId === surfaceSignal.id)!;
    const signal = p.signals.find((s) => s.id === surfaceSignal.id)!;
    signal.accuracy = 5;
    const about = `${channel.id}/${channel.receivers[0].device}`;
    const state = () => analogChecks(p).cases.find((x) => x.rule === 'analog-accuracy' && x.about === about)!.state;
    const row = () => p.messages.filter((m) => m.signalIds.includes(signal.id)).flatMap((m) => deliveriesOf(p, m.id, signal)).flatMap((d) => d.rows).find((x) => x.key === 'error')!;
    expect([errorBudget(channel, channel.receivers[0], signal).result, state(), row().verdict]).toEqual(['pass', 'holds', 'meets']);
    channel.receivers[0].errors!.gain!.basis = basis;
    expect([errorBudget(channel, channel.receivers[0], signal).result, state(), row().verdict]).toEqual(['estimate', 'open', 'unknown']);
    expect(row().text).toMatch(/by estimate, which is not proven/);
    expect(analogChecks(p).unassessed.map((x) => x.text).join(' ')).toContain(`within the accuracy by estimate, not proven: gain of ${channel.receivers[0].device} (${basis})`);
    // Over is over, whatever it rests on.
    signal.accuracy = 0.001;
    expect(state()).toBe('fails');
  });
});
