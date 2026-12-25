import type { Project } from '../model/types';

/**
 * A project as read from storage, with the revision that identifies exactly
 * that content: the same content has the same revision, whoever reads it and
 * however often it was changed in between.
 */
export interface Stored<P = Project> {
  project: P;
  revision: string;
  /** Something the user should know about how it was read. */
  warning?: string;
  /** Values stored beside the project that this version does not know. There for a copy to another place to take along. */
  unknown?: Record<string, unknown>;
}

/** Revision of storage that holds nothing yet. */
export const EMPTY = 'empty';

/** Someone else changed the stored project since the revision an edit was based on. Nothing was written. */
export class ConflictError<P = Project> extends Error {
  constructor(readonly stored: Stored<P> | undefined) {
    super(stored ? 'The stored project changed since it was loaded.' : 'The stored project is no longer there.');
  }
}

/** How far a save is: files written, of how many. */
export type Progress = (done: number, of: number) => void;

/** Storage cannot be reached at the moment. Says nothing about what it holds. */
export class UnreachableError extends Error {}

/** Marks the error of a save that may have been stored all the same, or will be when storage is opened next. `why` is a sentence for somebody who committed or released. */
export const unsure = <E extends Error>(e: E, why: string): E => Object.assign(e, { unsure: why });
export const whyUnsure = (e: unknown): string | undefined => (e as { unsure?: string }).unsure;

/** Something would have to be written, and storage was opened to read only. Nothing was written. */
export class ReadOnlyError extends Error {}

/**
 * Where a project is kept. The extension talks to storage only through this
 * interface. A new backend is a class that implements it, a kind in
 * location.ts and a case in `backend` in extension.ts. It need not check or
 * migrate what it holds: `checked` (checked.ts) does that for every backend.
 * test/repositoryContract.ts holds the rules below as tests to run against it.
 */
export interface ProjectRepository<P = Project> {
  /** The stored project, or undefined when nothing at all has been saved yet. Rejects when it is there but cannot be read, or was stored in a newer form than this version knows. */
  load(): Promise<Stored<P> | undefined>;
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
   *
   * `unknown` is for a copy into storage that holds nothing: values from
   * elsewhere to keep beside the project, as `load` gave them.
   *
   * `progress` is called where a save can take long.
   */
  save(project: P, base: string, unknown?: Record<string, unknown>, progress?: Progress): Promise<string>;
  /** What the next save does to what is stored beside storing the project, such as bringing it to a newer form, to tell people before it. Undefined when nothing. Absent where there is no such thing. */
  conversion?(project?: P): Promise<string | undefined>;
  /** Names of what else is kept in the same place and is no part of a project, to tell people before a first save. Absent where there is no such thing. */
  others?(): Promise<string[]>;
  /**
   * Calls back when the stored project changes from outside, e.g. a script or a git checkout. `onFine`: storage was looked
   * at and holds nothing new. `read` when its content was read for that, and is sound.
   */
  watch?(onChange: (stored: Stored<P>) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void): { dispose(): void };
}
