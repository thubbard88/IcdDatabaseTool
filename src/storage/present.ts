import { toMessages } from '../model/instances';
import type { Project } from '../model/types';
import { assertStorable } from './checked';
import { stored as inStoredForm } from './names';
import { designOfStored, kept } from './records';
import { ConflictError, type ProjectRepository, type Stored } from './repository';
import type { StoredProject } from './storedProject';

/**
 * A repository as the workbench uses it while it still works in the present
 * form alone. Only until the session and the store hold the records of format
 * 4 (`opened` and `kept` in records.ts): a project that uses what the present
 * form cannot say is refused, not cut down.
 */

/** The present form without the records behind it. */
export function plainly(s: StoredProject): Project {
  const { definitions, interfaces, subscriptions: _s, unplaced: _u, committed, ...rest } = s;
  if (interfaces.length || definitions.some((x) => x.revisions.length > 1)) throw new Error('This project has interfaces or revisions of definitions, which this build cannot edit yet.');
  return { ...rest, ...toMessages(designOfStored(s)), committed: toMessages(committed) } as Project;
}
const bare = <T extends object>(x: T): T => { const { records: _r, ...rest } = x as T & { records?: unknown }; return rest as T; };
/** Goes by the present form alone, whatever records came with it. */
export function fromPlain(p: Project): StoredProject {
  const s = bare(inStoredForm(p));
  return kept(s.committed ? { ...s, committed: bare(s.committed) } : s);
}

export function present(repository: ProjectRepository<StoredProject>): ProjectRepository<Project> {
  const shown = (s: Stored<StoredProject>): Stored => ({ ...s, project: plainly(s.project) });
  return {
    load: async () => { const s = await repository.load(); return s && shown(s); },
    async save(project, base, unknown, progress) {
      // Before it is converted, so that a message names the record as people know it.
      assertStorable(project);
      try {
        return await repository.save(fromPlain(project), base, unknown, progress);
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
