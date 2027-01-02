import { definitionOf } from './elements';
import type { LogicElement, Source } from './types';

/** In the order of the IDs, compared by their characters, so that it is the same on every computer. */
export const byId = <T extends { id: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** What goes into each port of an element, by the ID of the element. Port 1 is at place 0. A port without a line is left empty. */
export type Feeds = ReadonlyMap<string, readonly (Source | undefined)[]>;

export interface Order {
  elements: LogicElement[];
  /** One loop without a unit delay, in the direction of the lines. Empty when there is none. */
  loop: LogicElement[];
}

/**
 * The order that the data flow gives: an element comes after all that it reads. Of those that are ready, the one with the
 * lowest ID goes first. The place in a list changes nothing. An element that gives what it held reads nothing of this step.
 * To be joined with the order of blocks (#431).
 */
export function dataOrder(list: readonly LogicElement[], feeds: Feeds): Order {
  const all = byId(list);
  const at = new Map(all.map((e, i) => [e.id, i]));
  const reads = all.map((e) => (definitionOf(e)?.memory?.delayed ? [] : (feeds.get(e.id) ?? [])
    .flatMap((s) => (s && 'element' in s && at.has(s.element) ? [at.get(s.element)!] : []))));
  const done = new Set<number>();
  const elements: LogicElement[] = [];
  for (;;) {
    const next = all.findIndex((_, i) => !done.has(i) && reads[i].every((r) => done.has(r)));
    if (next < 0) break;
    done.add(next);
    elements.push(all[next]);
  }
  const left = all.findIndex((_, i) => !done.has(i));
  if (left < 0) return { elements, loop: [] };
  // Everything that is left reads something that is left. Going back along that ends in a loop.
  const way: number[] = [];
  let i = left;
  while (!way.includes(i)) { way.push(i); i = reads[i].find((r) => !done.has(r))!; }
  return { elements, loop: way.slice(way.indexOf(i)).reverse().map((x) => all[x]) };
}
