import { canonical, checksum } from '../sha256';
import { repeatedRecordIds } from './form';
import type { DefinitionRevision, Edited, InstanceDesign, InterfaceRevision, Note } from './types';

export type AnyRevision = DefinitionRevision | InterfaceRevision;
export const allRevisions = (d: InstanceDesign): AnyRevision[] => [...d.definitions.flatMap((x): AnyRevision[] => x.revisions), ...d.interfaces.flatMap((x): AnyRevision[] => x.revisions)];

/** What the checksum of a released revision covers: all of it but the state. */
export const revisionSum = (r: AnyRevision): string => {
  const { state: _state, released: _released, ...content } = r;
  return checksum(content);
};

/**
 * The way every edit is made. `work` changes a copy, and says what stands in the way. A released revision that differs
 * afterwards, or an ID that two records have, refuses the edit whatever made it: no editor has to remember either rule.
 */
export function edit(d: InstanceDesign, work: (next: InstanceDesign, notes: Note[]) => string[] | void): Edited {
  const next = structuredClone(d);
  const notes: Note[] = [];
  const problems = work(next, notes) ?? [];
  if (!problems.length) {
    const now = new Map(allRevisions(next).map((r) => [r.id, r]));
    for (const r of allRevisions(d)) {
      if (r.state === 'released' && canonical(r) !== canonical(now.get(r.id) ?? null)) problems.push(`${r.name} ${r.label} is released and cannot be changed. Make a new revision.`);
    }
    const before = new Set(repeatedRecordIds(d));
    problems.push(...repeatedRecordIds(next).filter((id) => !before.has(id)).map((id) => `${id} would be given to two records.`));
  }
  return problems.length ? { design: d, problems, notes: [] } : { design: next, problems, notes };
}
