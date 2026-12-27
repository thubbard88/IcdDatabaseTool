import type { Project } from '../../core/model/types';
import { busLoad, limitText } from './busLoad';
import { tryRate } from './frameReach';
import { busByName } from './routing';
import { timingPaths, type TimingPath } from './timing';

/** Rates offered when asking "what if this frame ran faster". */
export const STANDARD_RATES_HZ = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];

/** Stable key for a path: realization, frame position and signal. */
export const pathKey = (t: TimingPath) => `${t.realization.id}|${t.frame.id}|${t.signal.id}`;

/** A copy of the project with one frame of one realization sent at another rate. */
export function withFrameRate(p: Project, realizationId: string, frameIndex: number, rateHz: number): Project {
  return triedRate(p, realizationId, frameIndex, rateHz).project;
}
function triedRate(p: Project, realizationId: string, frameIndex: number, rateHz: number): ReturnType<typeof tryRate> {
  const frame = p.realizations.find((r) => r.id === realizationId)?.frames[frameIndex];
  return frame ? tryRate(p, frame.id, rateHz) : { project: p };
}

export interface WhatIf {
  rateHz: number;
  /** The same path, recomputed in the changed project. */
  path: TimingPath;
  loadBefore: string;
  loadAfter: string;
  /** Why the bus cannot take this rate. Empty when it is a rate to recommend. */
  conflicts: string[];
}

/**
 * The slowest standard rate, faster than today's, that is often enough for the
 * specified delay, keeps the end-to-end limit if there is one, and that the bus
 * can take. If only rates the bus cannot take would do, the first of those, with
 * the conflicts named: that is a hypothetical, not a recommendation. If nothing
 * is wrong with the path, the next faster rate. Undefined when no rate helps.
 * Where no rate keeps the limit, one that is often enough still helps.
 */
export function whatIfFaster(p: Project, path: TimingPath): WhatIf | undefined {
  const index = path.realization.frames.indexOf(path.frame);
  const key = pathKey(path);
  const bus = busByName(p, path.bus.name);
  const fits = (t: TimingPath, limit: boolean) => t.status !== 'overloaded' && !t.slow && !(limit && t.late);
  const fitsNow = !path.slow && !path.late;
  let slowOnly: WhatIf | undefined;
  let hypothetical: WhatIf | undefined;
  for (const rateHz of STANDARD_RATES_HZ.filter((r) => r > path.frame.rateHz)) {
    const { project: changed, fixed } = triedRate(p, path.realization.id, index, rateHz);
    const next = timingPaths(changed).find((t) => pathKey(t) === key);
    const busAfter = busByName(changed, path.bus.name);
    if (!next || !bus || !busAfter) return undefined;
    if (!fits(next, false) || (!path.slow && !fitsNow && next.late)) continue;
    const load = busLoad(changed, busAfter);
    const conflicts: string[] = fixed ? [fixed] : [];
    if (load.pct >= 100) conflicts.push(`${bus.name} would need ${load.text} of its capacity.`);
    else if (load.over) conflicts.push(`${bus.name} would be at ${load.text}, over ${limitText(bus, load)}.`);
    const result: WhatIf = { rateHz, path: next, loadBefore: busLoad(p, bus).text, loadAfter: load.text, conflicts };
    if (fitsNow || fits(next, true)) {
      if (!conflicts.length) return result;
      hypothetical ??= result;
    } else if (!conflicts.length) slowOnly ??= result;
  }
  return slowOnly ?? hypothetical;
}
