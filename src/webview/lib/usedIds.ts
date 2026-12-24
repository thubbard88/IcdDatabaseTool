import type { Design, Frame, Project, Realization } from '../model/types';

/**
 * Every realization and frame ID this project has ever given out, as far as it
 * can tell. An ID that went into a released baseline, a commit or someone's
 * code must not come back later meaning something else, so a new one is chosen
 * against this list and not only against what exists now.
 */

type Found = Pick<Realization, 'id'> & { frames?: Pick<Frame, 'id'>[] };
const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).flatMap((x) => {
    const r = x as Found | undefined;
    return r?.id ? [r.id, ...(r.frames ?? []).map((f) => f.id)] : [];
  });

export function usedIds(p: Project): Set<string> {
  const designs: (Pick<Design, 'realizations'> | undefined)[] = [p, p.committed, ...p.baselines.map((b) => b.snapshot)];
  const changes = p.history.flatMap((h) => h.changes ?? []).filter((c) => c.path[0] === 'realizations');
  return new Set([
    ...designs.flatMap((d) => idsOf(d?.realizations)),
    // A path names the realization, and below "frames" the frame. The values hold the rest.
    ...changes.flatMap((c) => [c.path[1], c.path[2] === 'frames' ? c.path[3] : undefined].filter((x): x is string => !!x)),
    ...changes.filter((c) => c.path.length <= 4).flatMap((c) => [...idsOf(c.before), ...idsOf(c.after)]),
    // Removed before it was ever committed: nothing else remembers it.
    ...Object.keys(p.removedIds ?? {}),
  ]);
}

/** Gives a realization's new frames their IDs. One it already has may stay; one it had before is passed over. */
export function numberFrames(p: Project, realizationId: string, frames: Frame[]): void {
  const now = new Set(p.realizations.find((r) => r.id === realizationId)?.frames.map((f) => f.id));
  const gone = new Set([...usedIds(p)].filter((id) => !now.has(id)));
  let n = 0;
  for (const f of frames) {
    do n += 1; while (gone.has(`${realizationId}-F${n}`));
    f.id = `${realizationId}-F${n}`;
  }
}
