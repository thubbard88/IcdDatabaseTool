import type { Project } from '../model/types';
import { busLoad } from './busLoad';
import { busByName } from './routing';
import { timingPaths, type TimingPath } from './timing';

/** Rates offered when asking "what if this frame ran faster". */
export const STANDARD_RATES_HZ = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** Stable key for a path: realization, frame position and signal. */
export const pathKey = (t: TimingPath) => `${t.realization.id}|${t.realization.frames.indexOf(t.frame)}|${t.signal.id}`;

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
}

/**
 * The slowest standard rate, faster than today's, at which the path meets its
 * limit with the wait counted. If the path already fits, the next faster rate.
 * Undefined when no rate helps (the bus transfer alone is over the limit).
 */
export function whatIfFaster(p: Project, path: TimingPath): WhatIf | undefined {
  const index = path.realization.frames.indexOf(path.frame);
  const key = pathKey(path);
  const fitsNow = path.waitMs + path.busMs + path.samplingMs <= path.limitMs;
  for (const rateHz of STANDARD_RATES_HZ.filter((r) => r > path.frame.rateHz)) {
    const changed = withFrameRate(p, path.realization.id, index, rateHz);
    const next = timingPaths(changed).find((t) => pathKey(t) === key);
    if (!next) return undefined;
    const totalMs = next.waitMs + next.busMs + next.samplingMs;
    if (!fitsNow && totalMs > next.limitMs) continue;
    const bus = busByName(p, path.bus.name);
    const busAfter = busByName(changed, path.bus.name);
    return {
      rateHz, path: next, totalMs, leftMs: next.limitMs - totalMs,
      loadBefore: bus ? busLoad(p, bus).text : '',
      loadAfter: busAfter ? busLoad(changed, busAfter).text : '',
    };
  }
  return undefined;
}
