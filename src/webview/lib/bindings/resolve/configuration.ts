import type { Configuration, Project, Target } from '../../../../core/model/types';
import type { Add } from './diagnostics';
import type { Lru } from './types';
import { idOf } from './values';

/**
 * Step 1: what each LRU of the design runs as. An LRU whose target cannot run it is software all the same, but of no
 * target: nothing is looked up for it, and the one error says why, not one for each of its values.
 */
export function readConfiguration(p: Project, c: Configuration, targets: Target[], add: Add): { lrus: Map<string, Lru>; software: Map<string, Target> } {
  const lrus = new Map<string, Lru>();
  const software = new Map<string, Target>();
  const byId = new Map(targets.map((t) => [t.id, t]));
  const known = new Set(p.devices.map(idOf));
  for (const lru of Object.keys(c.lrus)) {
    if (!known.has(lru)) add({ code: 'lru-gone', level: 'warning', record: c.id, lru, message: `${c.name} names ${lru}, which is not in this design. Take it out of the configuration.` });
  }
  for (const d of p.devices) {
    const id = idOf(d);
    const named = Object.hasOwn(c.lrus, id);
    const as = named ? c.lrus[id] : c.default;
    if (as === 'hardware' || as === 'off') { lrus.set(id, { id, runs: as }); continue; }
    lrus.set(id, { id, runs: 'software', target: as });
    const t = byId.get(as);
    // What the default says is said once, and what is said for one LRU with that LRU.
    const at = { record: c.id, target: as, ...(named ? { lru: id } : {}) };
    const who = named ? d.id : 'every LRU that is not named';
    if (!t) add({ code: 'target-gone', level: 'error', ...at, message: `${c.name} runs ${who} as ${as}, an endpoint that is not there. Choose another in the configuration.` });
    else if (t.kind === 'observer') add({ code: 'target-is-observer', level: 'error', ...at, message: `${c.name} runs ${who} as ${t.name}, which only records. Choose an endpoint that runs software.` });
    else {
      software.set(id, t);
      if (t.retired) add({ code: 'target-retired', level: 'warning', ...at, message: `${c.name} runs ${who} as ${t.name}, which is retired. Restore it, or choose another.` });
    }
  }
  return { lrus, software };
}
