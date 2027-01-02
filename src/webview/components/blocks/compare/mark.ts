/** What is marked in one version (issue 463). */

export type Change = 'new' | 'removed' | 'changed';
export interface Mark {
  change: Change;
  /** What is written at it: "new", "moved to control". */
  word: string;
}
