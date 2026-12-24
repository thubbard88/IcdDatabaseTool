/** How many keys each function keeps a result for: the project on screen and the few versions a screen compares it with. */
const KEEP = 8;

/**
 * Works something out once for each object and hands the same result to every
 * caller. The store replaces the project on every edit and never changes one
 * in place, so a result cannot go stale: a new project is a new key.
 *
 * Only the latest few results are kept. Undo holds up to 200 earlier projects,
 * and each would otherwise hold its own results for as long as it is there.
 * Callers share the result, so they must not change it. `known` says whether
 * it is there already, for a caller that can wait.
 */
export function once<K extends object, V extends object>(work: (key: K) => V): ((key: K) => V) & { known: (key: K) => boolean } {
  const done = new WeakMap<K, V>();
  const recent: WeakRef<K>[] = [];
  return Object.assign((key: K) => {
    const known = done.get(key);
    if (known) return known;
    const value = work(key);
    done.set(key, value);
    recent.push(new WeakRef(key));
    if (recent.length > KEEP) {
      const oldest = recent.shift()!.deref();
      if (oldest) done.delete(oldest);
    }
    return value;
  }, { known: (key: K) => done.has(key) });
}
