/** A list of requirements that is read from files (#444). The files stay the source: the list is not stored. */

export type Level = 'high' | 'low';

export interface ListedRequirement {
  id: string;
  /** Empty when the file gives none. */
  title: string;
  /** Not there when neither the file nor the rule says it. It is never guessed. */
  level?: Level;
  /** IDs of the parent requirements. They need not be in the list. */
  parents: string[];
  /** Empty when the file gives none. */
  status: string;
  file: string;
}

/** Something in a file that was not understood, or not read. */
export interface Problem {
  file: string;
  /** Counted from 1. In a CSV file it is the row that a spreadsheet shows. */
  line: number;
  text: string;
}

/**
 * How the user says the level: by the start of the ID, or by the file (a path, or
 * the path of a folder). The longest entry that fits decides.
 */
export interface LevelRule {
  by: 'id' | 'file';
  high: readonly string[];
  low: readonly string[];
}

/** What a reader of one format gives for one file. */
export interface Found {
  items: Item[];
  problems: Problem[];
}

/** One requirement as a file has it, before the rules of the user. */
export interface Item {
  id: string;
  title: string;
  status: string;
  parents: string[];
  /** IDs that this requirement names as its children. */
  children: string[];
  /** The level that the file itself says. */
  level?: Level;
  line: number;
}
