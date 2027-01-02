import type { BlockPlaces, Design, Project } from '../model/types';
import { same } from '../diff';
import { namesOfSoftware } from './words';

/**
 * Where blocks are drawn, when two people worked at the same time. A place says nothing about the program, so nobody is
 * asked: the stored one wins, as all others see it already, and the place of what is gone goes with it.
 */

type WithPlaces = Pick<Project, 'blockPlaces'> & Pick<Design, 'blocks' | 'blockTypes'>;

export function placesMerged(base: WithPlaces, local: WithPlaces, disk: WithPlaces, merged: Pick<Design, 'blocks' | 'blockTypes'>): BlockPlaces[] {
  const versions = [base, local, disk];
  if (!versions.some((p) => p.blockPlaces)) return [];
  const [was, own, stored] = versions.map((p) => new Map((p.blockPlaces ?? []).flatMap(({ id, at }) => Object.entries(at).map(([box, place]) => [`${id}/${box}`, place] as const))));
  const there = namesOfSoftware(merged);
  const [before, ours, theirs] = versions.map((p) => namesOfSoftware(p));
  const out = new Map<string, BlockPlaces>();
  for (const key of [...new Set([...own.keys(), ...stored.keys()])].sort()) {
    const [id, box] = key.split('/');
    // A box can be something that is no record, such as a dot. That is never gone.
    const known = before.has(box) || ours.has(box) || theirs.has(box);
    if (!there.has(id) || (known && !there.has(box))) continue;
    const changed = !same(stored.get(key), was.get(key));
    // Where one of the two removed the box, and it is kept, its place is that of the one who still had it.
    const place = known && !theirs.has(box) ? own.get(key) : (known && !ours.has(box)) || changed ? stored.get(key) : own.get(key);
    if (!place) continue;
    const held = out.get(id) ?? { id, at: {} };
    held.at[box] = place;
    out.set(id, held);
  }
  return [...out.values()];
}
