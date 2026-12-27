import type { Project } from '../core/model/types';
import { assertStorable } from './checked';
import { kept, opened } from '../core/stored/records';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import type { StoredProject } from '../core/stored/storedProject';

/**
 * A repository as the extension works with it: it gives projects as they are in memory, and stores the records behind
 * them. The one place on the host where a project changes between the two. A project whose records do not say what it
 * shows is refused by `kept`, before anything is written.
 */
export function inMemory(repository: ProjectRepository<StoredProject>, open: (s: StoredProject) => Project = opened, close: (p: Project) => StoredProject = kept): ProjectRepository<Project> {
  const shown = (s: Stored<StoredProject>): Stored => ({ ...s, project: open(s.project) });
  const conflict = (e: unknown): never => { throw e instanceof ConflictError && e.stored ? new ConflictError(shown(e.stored as Stored<StoredProject>)) : e; };
  return {
    load: async () => { const s = await repository.load(); return s && shown(s); },
    async save(project, base, unknown, progress, made) {
      // Before it is converted, so that a message names the record as people know it.
      assertStorable(project);
      return repository.save(close(project), base, unknown, progress, made && ((s) => made(shown(s)))).catch(conflict);
    },
    ...(repository.change && {
      change: async (work, { known, ...options }) => {
        // What is known already is not made once more, so that its records stay the same objects.
        const done = await repository.change!((s, seen) => { const next = work(seen ? { ...s, project: known } : shown(s), seen); assertStorable(next); return close(next); }, { ...options, known: close(known) }).catch(conflict);
        return { ...done, stored: shown(done.stored) };
      },
    }),
    ...(repository.act && { act: async (act, base) => { const s = await repository.act!(act, base).catch(conflict); return s && shown(s); } }),
    ...(repository.ask && { ask: (question) => repository.ask!(question) }),
    ...(repository.conversion && { conversion: (project) => repository.conversion!(project && close(project)) }),
    ...(repository.others && { others: () => repository.others!() }),
    ...(repository.access && { access: (how?: 'save') => repository.access!(how) }),
    ...(repository.watch && { watch: (onChange, onError, onFine, onAccess) => repository.watch!((s) => { try { onChange(shown(s)); } catch (e) { onError(e as Error); } }, onError, onFine, onAccess) }),
  };
}
