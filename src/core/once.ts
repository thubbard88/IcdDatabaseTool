/** How many keys each function keeps a result for: the project on screen and the few versions a screen compares it with. */
const KEEP = 8;

/**
 * Works something out once for each object and hands the same result to every
 * caller. The store replaces the project on every edit and never changes one
 * in place, so a result cannot go stale: a new project is a new key.
 *
 * Only the latest few results are kept. Undo holds up to 200 earlier projects,
 * and each would otherwise hold its own results for as long as it is there.
 * Callers share the result, so they must not change it.
 */
export function once<K extends object, V extends object>(work: (key: K) => V): (key: K) => V {
  const done = new WeakMap<K, V>();
  const recent: WeakRef<K>[] = [];
  // Most ask for the same one hundreds of thousands of times in a row. It is let go of once that work is over, so that it is not held for longer than by the map.
  let [lastKey, last, letsGo]: [K | undefined, V | undefined, boolean] = [undefined, undefined, false];
  const forget = () => { lastKey = undefined; last = undefined; letsGo = false; };
  const keep = (key: K, value: V): V => {
    lastKey = key;
    last = value;
    if (!letsGo) { letsGo = true; void Promise.resolve().then(forget); }
    return value;
  };
  return (key) => {
    if (key === lastKey) return last!;
    const known = done.get(key);
    if (known) return keep(key, known);
    const value = work(key);
    done.set(key, value);
    recent.push(new WeakRef(key));
    if (recent.length > KEEP) {
      const oldest = recent.shift()!.deref();
      if (oldest) done.delete(oldest);
    }
    return keep(key, value);
  };
}
