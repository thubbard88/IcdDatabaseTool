/**
 * Time as whole steps. A timed condition counts steps and never adds up seconds, so that no error can grow.
 * A time is rounded up to whole steps: it is never reached early. The only exception is the small tolerance below.
 *
 * Time passes between steps. At the first step at which a condition is true, or at which a state is entered, 0 has passed.
 * n steps AFTER it, n × dt has passed. So 2 s at 0.01 s is reached 200 steps after the first one, which is the 201st step.
 * The functions here give n, the steps after the first one.
 *
 * - A time above 0 takes at least 1 step, however short it is.
 * - A time of 0 is reached after 0 steps.
 * - A negative time, and one that is not a finite number, is refused with an error.
 * - A step time that is missing, 0, negative or not a finite number is refused with an error.
 */

/** The longest time that a block may wait for, in steps. Above it the tolerance would be a large part of a step. The findings of a block refuse it. */
export const MAX_STEPS = 100_000_000;

/** 2 / 0.01 may come out a little above or below 200. This much of a difference is an error of the division, not time. */
const tolerance = (ratio: number) => 1e-9 * Math.max(1, ratio);

function ratioOf(seconds: number, dt: number | undefined): number {
  if (dt === undefined || !(dt > 0) || !Number.isFinite(dt)) throw new RangeError(`The step time must be a number above 0, not ${dt}.`);
  if (!(seconds >= 0) || !Number.isFinite(seconds)) throw new RangeError(`A time must be 0 or more, not ${seconds}.`);
  return seconds / dt;
}

/** The steps after the first one until n × dt >= seconds: 200 for 2 s at 0.01 s, 7 for 2 s at 0.3 s. */
export function stepsToReach(seconds: number, dt: number | undefined): number {
  const ratio = ratioOf(seconds, dt);
  // Infinity minus its own tolerance is NaN. The tolerance must not take a whole step away, so a short time takes 1 step.
  return ratio === Infinity ? ratio : Math.max(seconds > 0 ? 1 : 0, Math.ceil(ratio - tolerance(ratio)));
}

/** The steps after the first one until n × dt > seconds: 201 for 2 s at 0.01 s, 7 for 2 s at 0.3 s. */
export function stepsToPass(seconds: number, dt: number | undefined): number {
  const ratio = ratioOf(seconds, dt);
  return Math.floor(ratio + tolerance(ratio)) + 1;
}
