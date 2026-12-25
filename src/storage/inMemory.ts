import type { Project } from '../model/types';
import { assertStorable } from './checked';
import { kept, opened } from './records';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import type { StoredProject } from './storedProject';

/**
 * A repository as the extension works with it: it gives projects as they are in memory, and stores the records behind
 * them. The one place on the host where a project changes between the two. A project whose records do not say what it
 * shows is refused by `kept`, before anything is written.
 */
export function inMemory(repository: ProjectRepository<StoredProject>, open: (s: StoredProject) => Project = opened, close: (p: Project) => StoredProject = kept): ProjectRepository<Project> {
  const shown = (s: Stored<StoredProject>): Stored => ({ ...s, project: open(s.project) });
  return {
    load: async () => { const s = await repository.load(); return s && shown(s); },
    async save(project, base, unknown, progress) {
      // Before it is converted, so that a message names the record as people know it.
      assertStorable(project);
      try {
        return await repository.save(close(project), base, unknown, progress);
      } catch (e) {
        if (!(e instanceof ConflictError) || !e.stored) throw e;
        throw new ConflictError(shown(e.stored as Stored<StoredProject>));
      }
    },
    ...(repository.conversion && { conversion: (project) => repository.conversion!(project && close(project)) }),
    ...(repository.others && { others: () => repository.others!() }),
    ...(repository.access && { access: () => repository.access!() }),
    ...(repository.watch && { watch: (onChange, onError, onFine, onAccess) => repository.watch!((s) => { try { onChange(shown(s)); } catch (e) { onError(e as Error); } }, onError, onFine, onAccess) }),
  };
}
