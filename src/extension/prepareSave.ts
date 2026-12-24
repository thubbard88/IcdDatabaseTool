import { markChanges, unnamedProblem } from '../webview/lib/people';
import { releaseRefusal } from '../webview/lib/releaseRule';
import type { Project } from '../webview/model/types';

/**
 * What the extension host does to every project on its way to storage, whatever
 * the webview sent: refuses a commit, release or decision without a name, and
 * a release the project does not allow, and marks who changed what.
 */
export function prepareSave(stored: Project, next: Project, by: string, at: string): { project: Project } | { refused: string } {
  const refused = unnamedProblem(stored, next) ?? releaseRefusal(stored, next);
  return refused ? { refused } : { project: markChanges(stored, next, by, at) };
}
