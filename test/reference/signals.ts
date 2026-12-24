/** Reference for sampled, quantized and analog values. */

/** A value that is held until the next one: the longest time it can be old, for steps that do not know of each other. */
export const oldestValue = (steps: { period: number; response: number }[]) =>
  steps.reduce((sum, step) => sum + step.period + step.response, 0);

/** Largest change of a signal within a time, from its fastest rate of change. */
export const changeWithin = (rate: number, time: number) => rate * time;
/** The same for a sine of this amplitude and frequency; above half a period it is the full swing. */
export const sineChangeWithin = (amplitude: number, frequency: number, time: number) =>
  time * frequency >= 0.5 ? 2 * amplitude : 2 * amplitude * Math.sin(Math.PI * frequency * time);

/** Rounding to the nearest step is off by at most half a step, cutting off by up to a whole one. */
export const quantizationError = (step: number, rounded = true) => (rounded ? step / 2 : step);
/** Step of a converter with 2^bits codes over a span. */
export const converterStep = (span: number, bits: number) => span / 2 ** bits;

/** First-order low pass: what is left of a sine, and the worst lag of a ramp. */
export const lowPassGain = (frequency: number, corner: number) => 1 / Math.hypot(1, frequency / corner);
export const lowPassLag = (corner: number) => 1 / (2 * Math.PI * corner);

/** Errors that may all be at their limit at once add up; the root of the squares holds only for independent ones. */
export const worstSum = (errors: number[]) => errors.reduce((sum, error) => sum + Math.abs(error), 0);
export const rootSum = (errors: number[]) => Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0));

/** An A/D or D/A converter that rounds to the nearest code and has no code for the very top of its range. */
export function convert(value: number, low: number, high: number, bits: number): number {
  const step = (high - low) / 2 ** bits;
  const code = Math.min(2 ** bits - 1, Math.max(0, Math.floor((value - low) / step + 0.5)));
  return low + code * step;
}
