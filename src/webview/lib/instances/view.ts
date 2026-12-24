import type { Edited, InstanceDesign, NewId } from './types';

/**
 * What a screen for shared definitions and their installations is given. It reads
 * `design` and changes it only through `run`, with an edit of this folder. The
 * store behind it can therefore change without a change to the screen.
 */
export interface InstanceView {
  design: InstanceDesign;
  /** Carries out one edit, as one step that Undo takes back. With a problem nothing is changed, and the problems are for the person to read. */
  run(edit: (d: InstanceDesign, newId: NewId) => Edited): Edited;
}
