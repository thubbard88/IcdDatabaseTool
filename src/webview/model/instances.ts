import { useMemo } from 'react';
import { designOfStored, keptToShow } from '../../storage/records';
import { editRecords } from '../lib/editRecords';
import type { InstanceView } from '../lib/instances/view';
import { useProject } from './store';

/** The definitions, interfaces and installations of the project on screen, by ID, for the screens that show and edit them. */
export function useInstances(): InstanceView {
  const { project, current, take } = useProject();
  return useMemo(() => ({
    design: designOfStored(keptToShow(project)),
    run: (edit) => {
      const { project: next, result } = editRecords(current(), edit);
      return take(() => next) ? result : { design: designOfStored(keptToShow(project)), problems: ['The edit would change a released revision, so nothing was changed.'], notes: [] };
    },
  }), [project, current, take]);
}
