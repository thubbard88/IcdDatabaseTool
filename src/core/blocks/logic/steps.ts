/**
 * The number of steps of dt after which a time is reached, rounded up to whole steps. The small slack keeps 2 s at
 * 0.01 s at 200 steps, where the division alone can give a little more. It never takes a whole step away: a time above 0
 * takes at least 1 step, however short it is. Only a time of 0 takes none.
 * To be replaced by stepsToReach in src/core/blocks/steps.ts of #445 when the two are joined. It gives the same.
 */
export function stepsOf(time: number, dt: number): number {
  const ratio = time / dt;
  // Infinity minus its own slack is NaN.
  return ratio === Infinity ? ratio : Math.max(time > 0 ? 1 : 0, Math.ceil(ratio - 1e-9 * Math.max(1, ratio)));
}
