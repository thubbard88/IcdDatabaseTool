/**
 * The number of steps of dt after which a time is reached, rounded up to whole steps. The small slack keeps 2 s at
 * 0.01 s at 200 steps, where the division alone can give a little more.
 * To be replaced by src/core/blocks/steps.ts of #445 when the two are joined. The rule is the same.
 */
export function stepsOf(time: number, dt: number): number {
  const steps = time / dt;
  // The outer max turns the -0 that a time of 0 gives into 0.
  return Math.max(0, Math.ceil(steps - 1e-9 * Math.max(1, steps)));
}
