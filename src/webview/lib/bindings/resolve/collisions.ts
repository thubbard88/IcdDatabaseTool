import type { Target } from '../../../../core/model/types';
import { compare, type Add } from './diagnostics';

/** Step 7: names that are written twice, or read and written, in one namespace: the LRU, or the whole target. */

export interface Use {
  target: Target;
  /** What the target calls it. */
  name: string;
  access: 'read' | 'write';
  /** As the variable states it, for the list of names. */
  type?: string;
  record: string;
  /** The key of its path, by which the uses are sorted. */
  key: string;
  cell: { lru: string; signal?: string; discrete?: string; subscription?: string; frame?: string; port?: string };
  /** Of one that is written: who publishes what it is written with. */
  source?: string;
  /** "FCC-A, [Mach]", for a sentence. */
  what: string;
}

export function collisions(uses: Use[], add: Add): void {
  const spaces = new Map<string, Use[]>();
  for (const u of uses) {
    const key = JSON.stringify([u.target.id, u.target.names === 'target' ? '' : u.cell.lru, u.name]);
    const own = spaces.get(key);
    if (own) own.push(u); else spaces.set(key, [u]);
  }
  for (const all of spaces.values()) {
    if (all.length < 2) continue;
    all.sort((a, b) => compare(a.key, b.key));
    const writes = all.filter((u) => u.access === 'write');
    const say = (u: Use, code: 'written-twice' | 'read-and-written', level: 'error' | 'warning', message: string) =>
      add({ code, level, record: u.record, ...u.cell, target: u.target.id, message });
    if (writes.length > 1) {
      const by = writes.map((x) => `${x.what} from ${x.source}`).join(' and ');
      for (const u of writes) say(u, 'written-twice', 'error', `${u.what}: ${u.name} is written by ${by}. Give each path a name of its own.`);
    }
    if (writes.length && writes.length < all.length) {
      for (const u of all) say(u, 'read-and-written', 'warning', `${u.what}: ${u.name} is both read and written. See that this is meant, or give one of them another name.`);
    }
  }
}
