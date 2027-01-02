import { namesOf, shownValue, stored as inStoredForm } from '../core/stored/names';
import { designOfStored, kept, keptDesign } from '../core/stored/records';
import { inWords } from '../core/changeWords';
import { isSoftware } from '../core/blocks/words';
import { asksAbout, newlyDangling, nowhere } from '../core/instances/references';
import { markChanges, unnamedProblem, withMarks } from '../core/people';
import { emptyProject } from '../core/model/empty';
import { refusedByPolicy } from '../core/releaseEvaluation';
import { alongPolicy, hasPolicy } from '../core/releasePolicy';
import { releaseRefusal } from '../core/releaseRule';
import { checkStanding } from '../core/governed';
import type { Governed } from '../core/model/governed';
import type { Project } from '../core/model/types';

/**
 * What the extension host does to every project on its way to storage, whatever
 * the webview sent: refuses a commit, release or decision without a name, and
 * a release the project does not allow, and marks who changed what. With a release
 * policy a new release is judged again here, by the policy that is stored. `before`
 * is undefined for a project that was never stored: what it was released by then
 * cannot be asked, and a copy with its releases has to be possible. `governed` of a governed project: there the server
 * decides, and this says the same beforehand, so that nothing is sent for nothing.
 */
export function prepareSave(before: Project | undefined, after: Project, by: string, at: string, governed?: Governed): { project: Project } | { refused: string } {
  const [stored, next] = [inStoredForm(before ?? emptyProject()), alongPolicy(inStoredForm(after))];
  const refused = unnamedProblem(stored, next) ?? (hasPolicy(stored) || hasPolicy(next) ? before && refusedByPolicy(stored, next, checkStanding(governed)) : releaseRefusal(stored, next));
  return refused ? { refused } : { project: withMarks(next, markChanges(kept(stored), kept(next), by, at).lastChanged) };
}

/**
 * References that lead nowhere in what is to be saved, and did not in what the edits were made on. No edit is meant to
 * leave one, and once it is saved Undo does not bring back what it led to. So whoever saves is asked. Of a project that was
 * never stored, what is committed in it counts as what it was: the sample has such a reference there, as it always had.
 * Not asked about a variable whose source is gone: the delete that does it says so, Checks reports it, and Software lists it.
 */
export function lostReferences(before: Project | undefined, after: Project): string[] {
  const next = inStoredForm(after);
  const names = namesOf(next, next);
  const known = before ? [keptDesign(before), keptDesign(before.committed)] : [keptDesign(next.committed)];
  const [design, committed] = [designOfStored(kept(next)), keptDesign(next.committed)];
  const say = inWords([design, committed, ...known]);
  return [...new Set([...newlyDangling(design, ...known), ...newlyDangling(committed, ...known)].filter(asksAbout).map((x) => nowhere(x, isSoftware({ path: x.record }) ? say : (id) => String(shownValue(names, id)))))];
}
