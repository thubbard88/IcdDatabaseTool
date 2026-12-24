import type { Project } from '../model/types';
import { assertStorable } from './checked';
import { converted, kept, opened } from './records';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import type { StoredProject } from './storedProject';

/** A repository as the workbench uses it: the project in memory on one side, and as it is kept on the other. */
export function present(repository: ProjectRepository<StoredProject>): ProjectRepository<Project> {
  const shown = (s: Stored<StoredProject>): Stored => ({ ...s, project: opened(s.project) });
  return {
    load: async () => { const s = await repository.load(); return s && shown(s); },
    async save(project, base, unknown) {
      // Before it is converted, so that a message names the record as people know it.
      assertStorable(project);
      try {
        return await repository.save(project.records ? kept(project) : converted(project), base, unknown);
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
