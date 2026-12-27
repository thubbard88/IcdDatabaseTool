import type { Project } from '../../core/model/types';
import { once } from '../../core/once';

/** For a kind whose colours all belong to others. test/contrast.test.ts holds them to both themes. */
export const MORE_COLORS = ['#e8d46a', '#ff9ed2', '#a3a8ff', '#b9e06c', '#5fd6d0'];
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** Two that can hardly be told apart count as one. */
const alike = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) < 40;

/**
 * A colour for each kind of bus, the same in the overview and in the compact drawing: that of one of its buses, if no other
 * kind has it, or else a free one. The kind always stands in words as well.
 */
export const kindColours = once((buses: Project['buses']): Map<string, string> => {
  const all = new Map<string, Set<string>>();
  for (const b of buses) all.set(b.protocol, new Set([...(all.get(b.protocol) ?? []), b.color]));
  const taken: string[] = [];
  const free = (c: string) => !taken.some((x) => alike(x, c));
  const out = new Map<string, string>();
  const give = (kind: string, colour: string) => { taken.push(colour); out.set(kind, colour); };
  const without: string[] = [];
  // First those that keep a colour of their own, so that none of them loses it to a kind that has to get another one.
  for (const [kind, own] of [...all].sort(([, a], [, b]) => a.size - b.size)) { const colour = [...own].find(free); if (colour) give(kind, colour); else without.push(kind); }
  for (const kind of without) give(kind, MORE_COLORS.find(free) ?? [...all.get(kind)!][0]);
  return out;
});
