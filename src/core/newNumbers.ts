/**
 * Gives new records their number: six digits, drawn at random. The next free
 * one would be the same for two people who each work in a copy of the project,
 * and a Git merge would then put two records with one ID side by side.
 */

/** A whole number from 0 up to, but not including, the one given. */
export type Random = (below: number) => number;
export const cryptoRandom: Random = (below) => crypto.getRandomValues(new Uint32Array(1))[0] % below;

/** No leading zero, so that all have six digits, and a text and a number stay the same thing. */
const LOWEST = 100_000;
const COUNT = 900_000;

export interface Numbers {
  /**
   * New IDs that begin with `prefix` and are not in `taken`, one after the
   * other. Whoever asks again gets the same ones, for as long as they are not
   * taken: so the ID that a form shows is the one the record then gets, however
   * often the screen is drawn in between.
   */
  source(prefix: string, taken: ReadonlySet<string>): () => string;
  /** One ID that nobody else is given, for a draft that writes it down. */
  take(prefix: string, taken: ReadonlySet<string>): string;
  /** Of the IDs that are offered, those that a record has now are never offered again: not after Undo, and not in another project or Git branch that is opened in the same window and does not have the record. */
  use(ids: () => ReadonlySet<string>): void;
  /** What has been offered and is not taken, to be offered again after a reload. */
  offered(taken: ReadonlySet<string>): Record<string, string[]>;
  offer(ids: unknown): void;
}

export function numbers(random: Random = cryptoRandom): Numbers {
  const pool = new Map<string, string[]>();
  /** All that are in the pool or were given. One set for all draws: an import draws thousands. */
  const drawn = new Set<string>();
  const poolOf = (prefix: string) => { const p = pool.get(prefix) ?? []; pool.set(prefix, p); return p; };
  const draw = (prefix: string, taken: ReadonlySet<string>): string => {
    const start = random(COUNT);
    // On from there while it is taken, which ends even when nearly all are.
    for (let i = 0; i < COUNT; i++) {
      const id = prefix + (LOWEST + ((start + i) % COUNT));
      if (taken.has(id) || drawn.has(id)) continue;
      drawn.add(id);
      return id;
    }
    throw new Error(`There are no free numbers left for ${prefix}.`);
  };
  const source = (prefix: string, taken: ReadonlySet<string>) => {
    let at = 0;
    return () => {
      const ids = poolOf(prefix);
      while (at < ids.length && taken.has(ids[at])) at += 1;
      if (at === ids.length) ids.push(draw(prefix, taken));
      return ids[at++];
    };
  };
  return {
    source,
    take(prefix, taken) {
      const id = source(prefix, taken)();
      pool.set(prefix, poolOf(prefix).filter((x) => x !== id));
      return id;
    },
    use(ids) {
      if (![...pool.values()].some((x) => x.length)) return;
      const there = ids();
      for (const [prefix, own] of pool) {
        pool.set(prefix, own.filter((id) => !there.has(id)));
      }
    },
    offered: (taken) => Object.fromEntries([...pool].map(([prefix, ids]) => [prefix, ids.filter((id) => !taken.has(id))]).filter(([, ids]) => ids.length)),
    offer(ids) {
      if (typeof ids !== 'object' || ids === null) return;
      for (const [prefix, list] of Object.entries(ids)) {
        if (!Array.isArray(list)) continue;
        const own = list.filter((id): id is string => typeof id === 'string' && id.startsWith(prefix) && /^[1-9]\d{5}$/.test(id.slice(prefix.length)));
        own.forEach((id) => drawn.add(id));
        pool.set(prefix, [...new Set([...own, ...poolOf(prefix)])]);
      }
    },
  };
}

/** The one the workbench uses. */
export const NUMBERS = numbers();
