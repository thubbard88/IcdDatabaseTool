import { canonical, checksum } from '../sha256';
import { refTo } from '../stored/names';
import { repeatedRecordIds } from './form';
import { lostBetween } from './hardware';
import type { DefinitionRevision, Edited, InstanceDesign, InterfaceRevision, Note } from './types';

export type AnyRevision = DefinitionRevision | InterfaceRevision;
type Revised = Pick<InstanceDesign, 'definitions' | 'interfaces'>;
export const allRevisions = (d: Revised): AnyRevision[] => [...d.definitions.flatMap((x): AnyRevision[] => x.revisions), ...d.interfaces.flatMap((x): AnyRevision[] => x.revisions)];

/** What the checksum of a released revision covers: all of it but the state. */
export const revisionSum = (r: AnyRevision): string => {
  const { state: _state, released: _released, ...content } = r;
  return checksum(content);
};

/**
 * Why an edit of a project cannot be taken: it changes a released revision. One that was released since the last save can
 * still be taken back, by Discard, but not changed.
 */
export function releasedChange(saved: Revised | undefined, before: Revised | undefined, after: Revised | undefined): string | undefined {
  if (!before || !after || (before.definitions === after.definitions && before.interfaces === after.interfaces)) return undefined;
  const now = new Map(allRevisions(after).map((r) => [r.id, r]));
  const stored = new Set(saved ? allRevisions(saved).filter((r) => r.state === 'released').map((r) => r.id) : []);
  const wrong = allRevisions(before).find((r) => {
    const next = now.get(r.id);
    return r.state === 'released' && next !== r && (next?.state === 'released' || stored.has(r.id)) && (!next || canonical(next) !== canonical(r));
  });
  return wrong && `${wrong.name} ${wrong.label} is released and cannot be changed. Make a new revision.`;
}

/**
 * Why an edit cannot be taken while a release is being stored: it changes a revision that is about to be final. `from`
 * and `to` are the design without the release and with it.
 */
export function releasingChange(from: Revised | undefined, to: Revised | undefined, before: Revised | undefined, after: Revised | undefined): string | undefined {
  if (!from || !to || !before || !after) return undefined;
  const was = new Set(allRevisions(from).filter((r) => r.state === 'released').map((r) => r.id));
  const going = new Set(allRevisions(to).filter((r) => r.state === 'released' && !was.has(r.id)).map((r) => r.id));
  if (!going.size) return undefined;
  const now = new Map(allRevisions(after).map((r) => [r.id, r]));
  const wrong = allRevisions(before).find((r) => going.has(r.id) && canonical(now.get(r.id) ?? null) !== canonical(r));
  return wrong && `${wrong.name} ${wrong.label} is being released, so it was not changed. Try again once that is done. A released revision is changed by making a new one.`;
}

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
    problems.push(...lostBetween(d, next, (ref) => next.devices.find((x) => refTo(x.id) === ref)?.name ?? ref));
  }
  return problems.length ? { design: d, problems, notes: [] } : { design: next, problems, notes };
}
