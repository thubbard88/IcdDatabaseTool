import { saysPath } from '../core/bindings/data';
import type { StoredProject } from '../core/stored/storedProject';

/**
 * What of a project an earlier version would misread, so that a project which holds any of it is stored in a newer form
 * and every other stays in the form it has. Asked of the design, of what is committed, of releases and of commits, as all
 * of them are read.
 */

type Mapping = { unit?: string; discreteId?: string; frameId?: string; unassigned?: boolean };

function holds(content: object, test: (m: Mapping) => boolean, fields: string[]): boolean {
  const { mappings, committed, baselines, history } = content as Partial<StoredProject>;
  const newer = (m: unknown) => typeof m === 'object' && m !== null && test(m);
  const some = (d: unknown) => ((d as { mappings?: unknown[] } | undefined)?.mappings ?? []).some(newer);
  return some({ mappings }) || some(committed) || (baselines ?? []).some((b) => some(b.snapshot))
    || (history ?? []).some((r) => (r.changes ?? []).some((c) => c.path[0] === 'mappings'
      && (fields.includes(c.path[2]) || (c.path.length === 1 ? [c.before, c.after].some((x) => Array.isArray(x) && x.some(newer)) : [c.before, c.after].some(newer)))));
}

/** Whether any flight software variable states a unit, a path, or that it has none. */
export const holdsPaths = (content: object): boolean => holds(content, (m) => !!m.unit || saysPath(m), ['unit', 'frameId', 'port', 'unassigned']);
/** Whether any flight software variable is one of a discrete (#338). */
export const holdsDiscretes = (content: object): boolean => holds(content, (m) => m.discreteId !== undefined, []);
