import type { Difference, LeftOut } from './generate/files';

/**
 * What the host of the editor tells the page of the generated files and the sources (issue 436). None of it is stored. In the
 * core, as the host and the page both read it.
 */
export interface BlocksCompared {
  /** The opening of the project that this is of. */
  session: number;
  /** The folder of generated files that was compared, as the setting names it. Absent: nothing was compared, and `why` says why. */
  folder?: string;
  /** Where that folder is on this computer, as the whole path. */
  place?: string;
  why?: string;
  /** Why the setting of the source folder is not used. */
  sourceWhy?: string;
  /** What `blocks generate --check` would name for the project as it is saved. */
  differences: Difference[];
  /** Files in the way that the workbench did not make. Nothing is written while there is one. */
  foreign: string[];
  /** Files that a run which was stopped left in the folder. */
  left: string[];
  /** Blocks that are not generated. */
  leftOut: LeftOut[];
  /** IDs of code blocks whose hand-written file was changed before their header on disk. A hint from file times. */
  older: string[];
  /** There are edits that are not saved, and so not compared. */
  unsaved: boolean;
}

/** A file that was changed by hand and may be written over: its content is the one that the person was asked about. */
export interface Agreed { path: string; sha256: string }
