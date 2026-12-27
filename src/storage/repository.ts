import type { Answer, Governed, GovernedAct, Question } from '../core/model/governed';
import type { Project } from '../core/model/types';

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
  /** How it stands for this account, when it is a governed project. */
  governed?: Governed;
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

/** Makes what shall be stored from what is stored. `seen`: that is still `base`. It can be asked more than once, and changes nothing outside. When it throws, nothing is written, and its error comes out as it is. */
export type Work<P = Project> = (stored: Stored<P>, seen: boolean) => P;
export interface ChangeOptions<P = Project> {
  /** The revision that the change starts from, and the project it is, as whoever asks has it. */
  base: string;
  known: P;
  progress?: Progress;
}
/** `over`: others had stored since `base`. `made`: the server of a governed project made something else of it than `Work` gave. */
export interface Changed<P = Project> { stored: Stored<P>; over: boolean; made: boolean }

/** Storage cannot be reached at the moment. Says nothing about what it holds. */
export class UnreachableError extends Error {}
/** The database does not let this account in. Trying again by itself could lock the account. */
export class RefusedError extends UnreachableError {}

/** Marks the error of a save that may have been stored all the same, or will be when storage is opened next. `why` is a sentence for somebody who committed or released. */
export const unsure = <E extends Error>(e: E, why: string): E => Object.assign(e, { unsure: why });
export const whyUnsure = (e: unknown): string | undefined => (e as { unsure?: string }).unsure;

/** A save would have to write where the account may not, which `access('save')` does not ask about. Nothing was written. */
export class NoRightError extends Error {}

/** Something would have to be written, and storage was opened to read only. Nothing was written. */
export class ReadOnlyError extends Error {}

/**
 * What the account in use may do with the project, as far as storage can find out before a save. `why` says why it cannot
 * be edited, and what to do. Whoever can load it can read it. `governed` of a governed project: it is edited by one right,
 * and approved and released by others.
 */
export type Access = ({ edit: true } | { edit: false; why: string }) & { governed?: Governed };

/** Said when storage gives no answer that can be used. Nothing is edited on a guess. */
export const unknownAccess = (e: unknown): Access => ({ edit: false, why: `The workbench cannot tell what you may do with this project, so it is open to read only. Run "ICD Workbench: Refresh" to ask again. ${(e as Error).message}` });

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
   *
   * `made` is given what is stored when that is not what was handed in: the server of a governed project puts its own
   * time, and the account for the name, into a commit. Whoever does not ask for it gets a revision that the next save
   * finds overtaken.
   */
  save(project: P, base: string, unknown?: Record<string, unknown>, progress?: Progress, made?: (stored: Stored<P>) => void): Promise<string>;
  /**
   * Makes what shall be stored from what is stored now, while nobody else can write: see `Work`. The rules of `save` hold
   * here too. Rejects with ConflictError when nothing is stored any more, or others were quicker again and again. Absent
   * where it is done with `save`: see byWhole.ts.
   */
  change?(work: Work<P>, options: ChangeOptions<P>): Promise<Changed<P>>;
  /** What the next save does to what is stored beside storing the project, such as bringing it to a newer form, to tell people before it. Undefined when nothing. Absent where there is no such thing. */
  conversion?(project?: P): Promise<string | undefined>;
  /**
   * What may be done now. Rejects with UnreachableError when there is no way to ask. Absent where everything that can be
   * read can be edited. 'save': only what costs little, before a save. That save throws, with the `why` that the whole question
   * would give, where it would have to write and may not, and writes nothing.
   */
  access?(how?: 'save'): Promise<Access>;
  /**
   * Has the server of a governed project carry out one act, at once. `base` is the revision that was on screen: with
   * another one stored, an approval, a release or a withdrawal rejects with ConflictError. Gives what is stored now, or
   * nothing when others changed something as well, which `watch` then brings. Rejects with the reason when it is
   * refused. Absent where no project is governed.
   */
  act?(act: GovernedAct, base: string): Promise<Stored<P> | undefined>;
  /** Answers a question about a governed project. */
  ask?(question: Question): Promise<Answer>;
  /** Names of what else is kept in the same place and is no part of a project, to tell people before a first save. Absent where there is no such thing. */
  others?(): Promise<string[]>;
  /**
   * Calls back when the stored project changes from outside, e.g. a script or a git checkout. `onFine`: storage was looked
   * at and holds nothing new. `read` when its content was read for that, and is sound. `onAccess`: what `access` would
   * give, also while nothing else changes, so that a right taken away or given back is seen.
   */
  watch?(onChange: (stored: Stored<P>) => void, onError: (error: Error) => void, onFine?: (read: boolean) => void, onAccess?: (access: Access) => void): { dispose(): void };
}
