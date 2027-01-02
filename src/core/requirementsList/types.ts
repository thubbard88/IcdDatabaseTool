/** A list of requirements that is read from files (#444). The files stay the source: the list is not stored. */

export type Level = 'high' | 'low';

export interface ListedRequirement {
  id: string;
  /** Empty when the file gives none. */
  title: string;
  /** High, low or both. Empty when neither the file nor the rule says it: it is never guessed. */
  levels: Level[];
  /** IDs of the parent requirements. They need not be in the list. */
  parents: string[];
  /** Empty when the file gives none. */
  status: string;
  file: string;
}

/** Something in a file that was not understood, or not read. */
export interface Problem {
  file: string;
  /** Counted from 1. In a CSV file it is the row that a spreadsheet shows. 0: about the whole file, or about the setting. */
  line: number;
  text: string;
  /** This entry stands for so many that are not listed. */
  more?: number;
}

/** Keeps the first problems and counts the rest: a file that is no list can have one in every line, and there are millions. */
export class Problems {
  private readonly list: Problem[] = [];
  private rest = 0;

  constructor(private readonly most: number, private readonly file = '') {}

  add(p: Problem): void {
    if (this.list.length < this.most) this.list.push(p);
    else this.rest += p.more ?? 1;
  }

  all(): Problem[] {
    return this.rest ? [...this.list, { file: this.file, line: 0, text: `Only the first ${this.most} problems are listed here. There are ${this.rest} more.`, more: this.rest }] : this.list;
  }
}

/** So many problems of one file are listed, and so many of all files together. */
export const LISTED = { file: 1000, all: 10_000 };

/**
 * How the user says the level: by the start of the ID, or by the file (a path, or
 * the path of a folder). The longest entry that fits wins. When the longest of both
 * lists are equally long, as the same entry in both, it is high and low level.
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
  /** The levels that the file itself says. Empty when it says none. */
  levels: Level[];
  line: number;
}

/** A title over several lines as one. Not with one pattern for the blanks round a break: that goes through a long run of blanks again and again. */
export const onOneLine = (text: string) => text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean).join(' ');
