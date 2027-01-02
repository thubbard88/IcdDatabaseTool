// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_STEPS, stepsToPass, stepsToReach } from '../../src/core/blocks/steps';

describe('a time as whole steps', () => {
  it.each([[2, 0.01, 200, 201], [2, 0.3, 7, 7], [0.1, 0.03, 4, 4], [0.3, 0.1, 3, 4], [0.7, 0.1, 7, 8], [1, 1 / 3, 3, 4], [1, 1 / 60, 60, 61], [0.001, 1, 1, 1], [1e-12, 1, 1, 1]])(
    '%d s at %d s is reached %i steps after the first one, and passed %i steps after it', (seconds, dt, reach, pass) => {
      expect([stepsToReach(seconds, dt), stepsToPass(seconds, dt)]).toEqual([reach, pass]);
    });

  it('is never reached early, for every whole number of milliseconds and many step times', () => {
    // Worked out in whole microseconds, where nothing is rounded.
    for (const us of [1000, 2500, 3000, 7000, 10000, 12500, 16000, 20000, 33000]) {
      for (let ms = 1; ms <= 3000; ms++) {
        expect(stepsToReach(ms / 1000, us / 1e6)).toBe(Math.ceil((ms * 1000) / us));
        expect(stepsToPass(ms / 1000, us / 1e6)).toBe(Math.floor((ms * 1000) / us) + 1);
      }
    }
  });

  it('a time of 0 is reached after 0 steps, and not after -0', () => {
    for (const zero of [0, -0]) expect(Object.is(stepsToReach(zero, 0.01), 0)).toBe(true);
    expect(stepsToPass(0, 0.01)).toBe(1);
  });

  it('refuses a negative time, and a step time that is 0, negative or missing', () => {
    for (const steps of [stepsToReach, stepsToPass]) {
      for (const dt of [0, -1, NaN, Infinity, undefined]) for (const time of [0, 1]) expect(() => steps(time, dt)).toThrow(/^The step time must be a number above 0/);
      for (const time of [-1, NaN, Infinity]) expect(() => steps(time, 1)).toThrow(/^A time must be 0 or more/);
    }
  });

  it('gives the number of steps of a very long time, so that a finding can refuse it', () => {
    expect(stepsToReach(MAX_STEPS, 1)).toBe(MAX_STEPS);
    expect(stepsToReach(MAX_STEPS + 1, 1)).toBeGreaterThan(MAX_STEPS);
    expect([stepsToReach(1e300, 1e-10), stepsToPass(1e300, 1e-10)]).toEqual([Infinity, Infinity]);
  });
});
