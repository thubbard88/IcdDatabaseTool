import { ChangedDirectlyError, designOfStored, kept, keptToShow, withDesign } from '../../storage/records';
import { settled } from '../../storage/names';
import { sourcesFollowed } from './bindings/follow';
import type { Project } from '../model/types';
import type { Edited, InstanceDesign, NewId } from './instances/types';
import { instanceIds, keepRemoved } from './usedIds';

/** The project as an edit of its records leaves it, also one that is only tried. */
export const projectWith = (p: Project, d: InstanceDesign): Project => sourcesFollowed(p, settled(keepRemoved(p, withDesign(p, d))));

/**
 * One edit of the records of a project. With a problem the project stays the same object, as when nothing changed. A
 * project that was changed past its records is not edited further, since the edit would lose that change.
 */
export function editRecords(p: Project, edit: (d: InstanceDesign, newId: NewId) => Edited): { project: Project; result: Edited } {
  let design: InstanceDesign;
  try { design = designOfStored(kept(p)); } catch (e) {
    if (!(e instanceof ChangedDirectlyError)) throw e;
    return { project: p, result: { design: designOfStored(keptToShow(p)), problems: [e.message], notes: [] } };
  }
  const result = edit(design, instanceIds(p));
  if (result.problems.length || result.design === design) return { project: p, result };
  const project = projectWith(p, result.design);
  return { project, result: { ...result, design: designOfStored(kept(project)) } };
}
