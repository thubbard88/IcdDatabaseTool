import { releaseBlockers, release, candidateOf } from '../../src/core/baselines';
import { commitChanges, pendingChanges } from '../../src/core/changes';
import { runChecks } from '../../src/core/checks';
import { changeId } from '../../src/core/diff';
import type { InstanceDesign } from '../../src/core/instances/types';
import { designOfStored, keptToShow, withDesign } from '../../src/core/stored/records';
import type { Project } from '../../src/core/model/types';

/** Commits and the release, made as the Changes and Release screens make them. */

export const AUTHOR = 'Example data';
export const designOf = (p: Project): InstanceDesign => structuredClone(designOfStored(keptToShow(p)));
export const edit = (p: Project, how: (d: InstanceDesign) => void): Project => {
  const d = designOf(p);
  how(d);
  return withDesign(p, d);
};

export function commit(p: Project, hour: number, message: string): Project {
  const next = commitChanges(p, pendingChanges(p).map(changeId), { message, author: AUTHOR, date: `2026-12-25T${String(hour).padStart(2, '0')}:00:00.000Z` });
  if (next === p || pendingChanges(next).length) throw new Error(`Not committed: ${message}`);
  return next;
}

export function releaseAll(p: Project, label: string, hour: number): Project {
  const blockers = releaseBlockers(p, p);
  if (blockers.length) throw new Error(`Release is blocked: ${blockers.join(', ')}. ${runChecks(p).findings.filter((f) => f.level === 'Error').map((f) => `${f.rule} ${f.item}: ${f.text}`).join(' | ')}`);
  const made = release(p, candidateOf(p), label, AUTHOR, `2026-12-25T${String(hour).padStart(2, '0')}:00:00.000Z`);
  if (made.error) throw new Error(made.error);
  return made.project;
}
