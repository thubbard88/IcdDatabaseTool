import type { Project } from '../../../core/model/types';
import type { Edited, InstanceDesign, NewId } from '../../../core/instances/types';

/** How a release of revisions ended: those that are released and saved, by name, or why none is. */
export type Released = { ok: true; names: string[]; project: Project } | { ok: false; problems: string[] };

/**
 * What a screen for shared definitions and their installations is given. It reads
 * `design` and changes it only through `run`, with an edit of this folder. The
 * store behind it can therefore change without a change to the screen.
 */
export interface InstanceView {
  design: InstanceDesign;
  /** The project that the design is of. */
  project: Project;
  /** Carries out one edit, as one step that Undo takes back. With a problem nothing is changed, and the problems are for the person to read. */
  run(edit: (d: InstanceDesign, newId: NewId) => Edited): Edited;
  /**
   * Releases revisions. What `edit` releases is stored at once, with the unsaved edits, and is no edit itself: Undo does
   * not take it back. Nothing changes until storage has confirmed it, and `done` is told then, or why there is none.
   */
  release(edit: (d: InstanceDesign) => Edited, done: (how: Released) => void): void;
}
