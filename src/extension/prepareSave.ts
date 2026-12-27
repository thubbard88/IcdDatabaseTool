import { namesOf, shownValue, stored as inStoredForm } from '../core/stored/names';
import { designOfStored, kept, keptDesign } from '../core/stored/records';
import { asksAbout, newlyDangling, nowhere } from '../core/instances/references';
import { markChanges, unnamedProblem, withMarks } from '../core/people';
import { alongPolicy } from '../core/releasePolicy';
import { releaseRefusal } from '../core/releaseRule';
import type { Project } from '../core/model/types';

/**
 * What the extension host does to every project on its way to storage, whatever
 * the webview sent: refuses a commit, release or decision without a name, and
 * a release the project does not allow, and marks who changed what.
 */
export function prepareSave(before: Project, after: Project, by: string, at: string): { project: Project } | { refused: string } {
  const [stored, next] = [inStoredForm(before), alongPolicy(inStoredForm(after))];
  const refused = unnamedProblem(stored, next) ?? releaseRefusal(stored, next);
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
  return [...new Set([...newlyDangling(design, ...known), ...newlyDangling(committed, ...known)].filter(asksAbout).map((x) => nowhere(x, (id) => String(shownValue(names, id)))))];
}
