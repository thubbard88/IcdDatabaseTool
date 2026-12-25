import type { Diagnostic } from './types';

/** Codepoint order, so that the result is the same in every locale. */
export const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const sortedBy = <T>(xs: Iterable<T>, ...keys: ((x: T) => string | undefined)[]): T[] =>
  [...xs].sort((a, b) => { for (const k of keys) { const d = compare(k(a) ?? '', k(b) ?? ''); if (d) return d; } return 0; });

export type Add = (d: Diagnostic) => void;

/** Collects the diagnostics, each once, and gives them sorted by the IDs they are about. */
export function collector(): { add: Add; list: () => Diagnostic[] } {
  const found = new Map<string, Diagnostic>();
  return {
    add: (d) => {
      const clean = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) as unknown as Diagnostic;
      found.set(JSON.stringify([d.code, d.record, d.lru, d.signal, d.subscription, d.frame, d.port, d.target]), clean);
    },
    list: () => sortedBy(found.values(), (d) => d.lru, (d) => d.signal, (d) => d.subscription, (d) => d.frame, (d) => d.port, (d) => d.target, (d) => d.code, (d) => d.record),
  };
}
