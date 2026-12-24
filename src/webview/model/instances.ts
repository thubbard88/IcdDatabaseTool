import { useMemo } from 'react';
import { ChangedDirectlyError, designOfStored, kept, keptToShow, withDesign } from '../../storage/records';
import { settled } from '../../storage/names';
import type { Edited, InstanceDesign, NewId } from '../lib/instances/types';
import type { InstanceView } from '../lib/instances/view';
import { instanceIds, keepRemoved } from '../lib/usedIds';
import { useProject } from './store';
import type { Project } from './types';

/** The project as an edit of its records leaves it, also one that is only tried. */
export const projectWith = (p: Project, d: InstanceDesign): Project => settled(keepRemoved(p, withDesign(p, d)));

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

/** The definitions, interfaces and installations of the project on screen, by ID, for the screens that show and edit them. */
export function useInstances(): InstanceView {
  const { project, current, take } = useProject();
  return useMemo(() => ({
    design: designOfStored(keptToShow(project)), project,
    run: (edit) => {
      const { project: next, result } = editRecords(current(), edit);
      let why = 'The edit was not taken, so nothing was changed.';
      return next === current() || take(() => next, (x) => { why = x; }) ? result : { design: designOfStored(keptToShow(current())), problems: [why], notes: [] };
    },
  }), [project, current, take]);
}
