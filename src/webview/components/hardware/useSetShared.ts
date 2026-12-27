import type { Say } from '../../../core/instances/hardwareWrite';
import type { Project } from '../../../core/model/types';
import { attempt, changeShared, type SharedField } from '../../lib/hardware/here';
import { useProject } from '../../model/store';

/** Changes a value of the description, as one edit. Gives why it was refused, so that the form can say so and keep what was typed. */
export function useSetShared(): (x: SharedField, change: (p: Project, say: Say) => Project, say: Say) => string | undefined {
  const { project, update } = useProject();
  return (x, change, say) => {
    const edit = (p: Project) => changeShared(p, x, change, say);
    const done = attempt(project, edit);
    if ('why' in done) return done.why;
    return update((p) => (p === project ? done.next : edit(p))) ? undefined : 'The edit was not taken, so nothing was changed.';
  };
}
