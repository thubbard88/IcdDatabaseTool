import type { Project } from '../model/types';
import { assertStorable } from './checked';
import { stored as inStoredForm } from './names';
import { converted, opened } from './records';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import type { StoredProject } from './storedProject';

/**
 * A repository as the workbench uses it while it still works in the present
 * form alone. Only until the model holds the records of format 4 itself: a
 * project that uses what the present form cannot say is refused, not cut down.
 */
export function present(repository: ProjectRepository<StoredProject>): ProjectRepository<Project> {
  const shown = (s: Stored<StoredProject>): Stored => {
    const project = opened(s.project);
    if (s.project.interfaces.length || s.project.definitions.some((x) => x.revisions.length > 1)) throw new Error('This project has interfaces or revisions of definitions, which this build cannot edit yet.');
    return { ...s, project };
  };
  return {
    load: async () => { const s = await repository.load(); return s && shown(s); },
    async save(project, base, unknown) {
      // Before it is converted, so that a message names the record as people know it.
      assertStorable(project);
      try {
        return await repository.save(converted(inStoredForm(project)), base, unknown);
      } catch (e) {
        if (!(e instanceof ConflictError) || !e.stored) throw e;
        throw new ConflictError(shown(e.stored as Stored<StoredProject>));
      }
    },
    ...(repository.conversion && { conversion: () => repository.conversion!() }),
    ...(repository.others && { others: () => repository.others!() }),
    ...(repository.watch && { watch: (onChange, onError, onFine) => repository.watch!((s) => { try { onChange(shown(s)); } catch (e) { onError(e as Error); } }, onError, onFine) }),
  };
}
