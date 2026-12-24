import type { Project } from '../model/types';

/**
 * A project as read from storage, with the revision that identifies exactly
 * that content: the same content has the same revision, whoever reads it and
 * however often it was changed in between.
 */
export interface Stored {
  project: Project;
  revision: string;
  /** Something the user should know about how it was read. */
  warning?: string;
}

/** Revision of storage that holds nothing yet. */
export const EMPTY = 'empty';

/** Someone else changed the stored project since the revision an edit was based on. Nothing was written. */
export class ConflictError extends Error {
  constructor(readonly stored: Stored | undefined) {
    super(stored ? 'The stored project changed since it was loaded.' : 'The stored project is no longer there.');
  }
}

/**
 * Where a project is kept. The extension talks to storage only through this
 * interface. A new backend is a class that implements it, a kind in
 * location.ts and a case in `backend` in extension.ts. It need not check or
 * migrate what it holds: `checked` (checked.ts) does that for every backend.
 * test/repositoryContract.ts holds the rules below as tests to run against it.
 */
export interface ProjectRepository {
  /** The stored project, or undefined when nothing at all has been saved yet. Rejects when it is there but cannot be read, or was stored in a newer form than this version knows. */
  load(): Promise<Stored | undefined>;
  /**
   * Stores all of the project or none of it, and gives the new revision.
   * Rejects with ConflictError, holding what is stored now, when storage no
   * longer holds `base`. Not when it already holds this very project: then
   * there is nothing to write, and it gives the revision.
   *
   * Loses nothing without saying so. What storage holds beside the project,
   * put there by a newer version or by hand, is kept as it is; storage in a
   * newer form than this version knows is not written to at all, here or in
   * `load`; and a project that could not be read back is refused, naming the
   * record (see storable.ts).
   */
  save(project: Project, base: string): Promise<string>;
  /** Calls back when the stored project changes from outside, e.g. a script or a git checkout. */
  watch?(onChange: (stored: Stored) => void, onError: (error: Error) => void): { dispose(): void };
}
