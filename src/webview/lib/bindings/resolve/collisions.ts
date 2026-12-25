import type { SoftwareMapping, Target } from '../../../model/types';
import { compare, type Add } from './diagnostics';

/** Step 7: paths that are written twice, or read and written, in one namespace: the LRU, or the whole target. */

export interface Use {
  target: Target;
  path: string;
  access: 'read' | 'write';
  record: string;
  lru: string;
  signal: string;
  subscription?: string;
  /** Of a variable of the design: the record it is, which another value can share. */
  mapping?: SoftwareMapping;
  /** Of one that is written: who publishes what it is written with. */
  source?: string;
  /** "FCC-A, [Mach]", for a sentence. */
  what: string;
}

export function collisions(uses: Use[], add: Add): void {
  const spaces = new Map<string, Use[]>();
  for (const u of uses) {
    const key = JSON.stringify([u.target.id, u.target.names === 'target' ? '' : u.lru, u.path]);
    const own = spaces.get(key);
    if (own) own.push(u); else spaces.set(key, [u]);
  }
  for (const all of spaces.values()) {
    if (all.length < 2) continue;
    all.sort((a, b) => compare(a.lru, b.lru) || compare(a.signal, b.signal) || compare(a.subscription ?? '', b.subscription ?? ''));
    const writes = all.filter((u) => u.access === 'write');
    const say = (u: Use, code: 'written-twice' | 'read-and-written' | 'several-paths', level: 'error' | 'warning' | 'note', message: string) =>
      add({ code, level, record: u.record, lru: u.lru, signal: u.signal, subscription: u.subscription, target: u.target.id, message });

    // One variable of the design that one publisher writes by two of its messages is one variable, not two writes.
    const one = new Map<SoftwareMapping, Map<string, Use[]>>();
    let distinct = 0;
    for (const u of writes) {
      if (!u.mapping) { distinct++; continue; }
      const sources = one.get(u.mapping) ?? new Map<string, Use[]>();
      one.set(u.mapping, sources);
      const same = sources.get(u.source!);
      if (same) same.push(u); else { sources.set(u.source!, [u]); distinct++; }
    }
    if (distinct > 1) {
      const from = [...new Set(writes.map((u) => u.source))].sort().join(' and ');
      const shared = [...one.values()].some((x) => x.size > 1);
      for (const u of writes) {
        say(u, 'written-twice', 'error', shared
          ? `${u.what}: one variable, ${u.path}, is written from two sources, ${from}. Give each source a variable of its own.`
          : `${u.what}: ${u.path} is written by ${writes.map((x) => `${x.what} from ${x.source}`).join(' and ')}. Give each value a path of its own.`);
      }
    } else {
      for (const same of [...one.values()].flatMap((x) => [...x.values()]).filter((x) => x.length > 1)) {
        for (const u of same) say(u, 'several-paths', 'note', `${u.what}: ${u.path} is written from ${same.length} messages of ${u.source}. The ICD does not say which the software takes.`);
      }
    }
    if (writes.length && writes.length < all.length) {
      for (const u of all) say(u, 'read-and-written', 'warning', `${u.what}: ${u.path} is both read and written. See that this is meant, or give one of them another path.`);
    }
  }
}
