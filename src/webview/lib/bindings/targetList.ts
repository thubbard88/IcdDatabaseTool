import type { Project } from '../../../core/model/types';
import { allTargets } from './data';
import { changeTarget, type Edited } from './edit';

/** The project with one target a step earlier or later among the columns. */
export function movedTarget(p: Project, id: string, by: -1 | 1): Edited {
  const order = allTargets(p).map((t) => t.id);
  const at = order.indexOf(id);
  if (at < 0 || order[at + by] === undefined) return { project: p, id };
  [order[at], order[at + by]] = [order[at + by], order[at]];
  // Every place is its number in the order, so that none are equal.
  let next = p;
  for (const [i, x] of order.entries()) {
    if (allTargets(next).find((t) => t.id === x)!.place === i + 1) continue;
    const r = changeTarget(next, x, { place: i + 1 });
    if (r.refused !== undefined) return r;
    next = r.project;
  }
  return { project: next, id };
}
