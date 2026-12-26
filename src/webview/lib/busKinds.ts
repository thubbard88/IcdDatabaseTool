import type { Project } from '../model/types';
import { once } from './once';

/**
 * A colour for each kind of bus, the same in the overview and in the compact drawing: that of one of its buses, if there is
 * one that no other kind has. The kind always stands in words as well, also where two look alike.
 */
export const kindColours = once((buses: Project['buses']): Map<string, string> => {
  const all = new Map<string, Set<string>>();
  for (const b of buses) all.set(b.protocol, new Set([...(all.get(b.protocol) ?? []), b.color]));
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const [kind, own] of [...all].sort(([, a], [, b]) => a.size - b.size)) {
    const colour = [...own].find((c) => !taken.has(c)) ?? [...own][0];
    taken.add(colour);
    out.set(kind, colour);
  }
  return out;
});
