import type { Project } from '../../model/types';
import { changeSignals } from '../../editSignals';
import type { Problems } from '../../newSignal';
import { signalById } from '../../routing';

/** What is required of several signals, changed in one table. Each signal follows the rule of its page: edited in place, or replaced once it is committed. */

export { stored, without } from '../../editSignals';
export type ReqKey = 'rateHz' | 'resolution' | 'latencyMs' | 'endToEndMs' | 'description';
export const REQUIREMENTS: { key: ReqKey; label: string }[] = [
  { key: 'rateHz', label: 'Required rate (Hz)' }, { key: 'resolution', label: 'Resolution' }, { key: 'latencyMs', label: 'Specified delay (ms)' },
  { key: 'endToEndMs', label: 'End-to-end limit (ms)' }, { key: 'description', label: 'Description' },
];
export type ReqCells = Partial<Record<ReqKey, string>>;

export interface ReqChange {
  project: Project;
  /** By signal ID, by column. */
  problems: Record<string, Problems>;
  changed: string[];
  /** Those that are committed, so that a new signal takes their place. */
  replaced: string[];
}

export function changeRequirements(p: Project, typed: Record<string, ReqCells>): ReqChange {
  const { project, outcomes } = changeSignals(p, new Map(Object.entries(typed)));
  const out: ReqChange = { project: p, problems: {}, changed: [], replaced: [] };
  for (const [id, { way, closed, problems }] of outcomes) {
    const s = signalById(p, id);
    if (!s || s.retiredBy) continue;
    if (problems) out.problems[id] = problems;
    // At the first value that asks for a new signal, as the table has no other place for it.
    if (closed) out.problems[id] = { [(Object.keys(typed[id]) as ReqKey[]).find((k) => k !== 'description') ?? 'description']: closed };
    if (way) out.changed.push(s.name);
    if (way === 'replace') out.replaced.push(s.name);
  }
  return Object.keys(out.problems).length ? out : { ...out, project };
}
