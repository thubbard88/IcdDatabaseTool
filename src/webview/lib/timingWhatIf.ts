import type { Project } from '../model/types';
import { busLoad } from './busLoad';
import { busByName } from './routing';
import { marginMs, timingPaths, type TimingPath } from './timing';

/** Rates offered when asking "what if this frame ran faster". */
export const STANDARD_RATES_HZ = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** Stable key for a path: realization, frame position and signal. */
export const pathKey = (t: TimingPath) => `${t.realization.id}|${t.frame.id}|${t.signal.id}`;

/** A copy of the project with one frame of one realization sent at another rate. */
export function withFrameRate(p: Project, realizationId: string, frameIndex: number, rateHz: number): Project {
  return {
    ...p,
    realizations: p.realizations.map((r) =>
      r.id !== realizationId ? r : { ...r, frames: r.frames.map((f, i) => (i === frameIndex ? { ...f, rateHz } : f)) },
    ),
  };
}

export interface WhatIf {
  rateHz: number;
  /** The same path, recomputed in the changed project. */
  path: TimingPath;
  totalMs: number;
  /** Limit minus total; negative when still over. */
  leftMs: number;
  loadBefore: string;
  loadAfter: string;
  /** Why the bus cannot take this rate. Empty when it is a rate to recommend. */
  conflicts: string[];
}

/**
 * The slowest standard rate, faster than today's, at which the path meets its
 * limit with the wait counted and the bus can take the extra load. If only
 * rates the bus cannot take would meet the limit, the first of those, with the
 * conflicts named: that is a hypothetical, not a recommendation. If the path
 * already fits, the next faster rate. Undefined when no rate helps.
 */
export function whatIfFaster(p: Project, path: TimingPath): WhatIf | undefined {
  const index = path.realization.frames.indexOf(path.frame);
  const key = pathKey(path);
  const bus = busByName(p, path.bus.name);
  const fitsNow = marginMs(path, true) >= 0 && path.bound.status !== 'overload';
  let hypothetical: WhatIf | undefined;
  for (const rateHz of STANDARD_RATES_HZ.filter((r) => r > path.frame.rateHz)) {
    const changed = withFrameRate(p, path.realization.id, index, rateHz);
    const next = timingPaths(changed).find((t) => pathKey(t) === key);
    const busAfter = busByName(changed, path.bus.name);
    if (!next || !bus || !busAfter) return undefined;
    const totalMs = next.waitMs + next.busMs + next.samplingMs;
    if (!fitsNow && totalMs > next.limitMs) continue;
    const load = busLoad(changed, busAfter);
    const conflicts: string[] = [];
    if (load.pct >= 100) conflicts.push(`${bus.name} would need ${load.text} of its capacity.`);
    else if (load.over) conflicts.push(`${bus.name} would be at ${load.text}, over its ${bus.loadLimitPct}% load limit.`);
    if (next.bound.status === 'overload' && load.pct < 100) conflicts.push(next.bound.reason);
    const result: WhatIf = { rateHz, path: next, totalMs, leftMs: next.limitMs - totalMs, loadBefore: busLoad(p, bus).text, loadAfter: load.text, conflicts };
    if (!conflicts.length) return result;
    hypothetical ??= result;
  }
  return hypothetical;
}
