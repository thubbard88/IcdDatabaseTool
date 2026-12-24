import { useMemo } from 'react';
import { designOfStored, keptToShow } from '../../storage/records';
import { editRecords } from '../lib/editRecords';
import type { InstanceView } from '../lib/instances/view';
import { useProject } from './store';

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
