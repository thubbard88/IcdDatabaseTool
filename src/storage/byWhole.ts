import { ConflictError, type Changed, type ChangeOptions, type ProjectRepository, type Stored, type Work } from './repository';

/** How often it starts over because somebody else was quicker. */
const TRIES = 5;

/**
 * `change` for storage without its own, made of whole saves. No lock is held between two of them: a save that is refused
 * brings what is stored by then, and the work is done once more on that. It is the measure for every `change` that writes
 * less. See docs/design/change-sets.md.
 */
export async function changeByWhole<P>(repository: ProjectRepository<P>, work: Work<P>, { base, known, progress }: ChangeOptions<P>): Promise<Changed<P>> {
  // `save` finds out whether this is what is stored, so it is not read before.
  let on: Stored<P> = { project: known, revision: base };
  for (let tries = 1; ; tries++) {
    const over = on.revision !== base;
    const project = work(on, !over);
    let made: Stored<P> | undefined;
    try {
      const revision = await repository.save(project, on.revision, undefined, progress, (now) => { made = now; });
      return { stored: made ?? { project, revision }, over, made: !!made };
    } catch (e) {
      if (!(e instanceof ConflictError) || !e.stored || tries === TRIES) throw e;
      on = e.stored as Stored<P>;
    }
  }
}

/** Every storage can be changed: with its own `change`, or by whole saves. */
export const changeIn = <P>(repository: ProjectRepository<P>, work: Work<P>, options: ChangeOptions<P>): Promise<Changed<P>> =>
  (repository.change ? repository.change(work, options) : changeByWhole(repository, work, options));
