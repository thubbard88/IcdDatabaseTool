/**
 * What a merge says beside its questions, each with what it is about. Whoever has to decide something by it goes by the
 * kind, and never by the words.
 */
export type NoteKind =
  /** A new record got another ID, a commit or a revision another label, an LRU or bus another code in requirement IDs, a release another checksum. */
  | 'new ID' | 'new label' | 'new code' | 'new checksum'
  /** A revision was released there. Our edits of it are in a new one; or it stays, though we removed it; or we released it too, and theirs holds. */
  | 'edits moved' | 'removal undone' | 'released twice'
  /** The stored history lacks commits that it had. */
  | 'history gone'
  /** What our commit, release or approval says now that somebody else's work is below it. */
  | 'commit differs' | 'release differs'
  /** What an answer that a person gave does. */
  | 'answer'
  /** An LRU went on to another revision, without what was changed in the one it had. */
  | 'left behind'
  /** Something set by one of the two has no place any more. */
  | 'value lost' | 'names lost' | 'integration lost'
  /** The two versions do not fit together, as they are worked on or as they are committed. */
  | 'unfit' | 'unfit committed'
  /** The software blocks do not fit together, in the same two ways. Each has `block`. */
  | 'blocks unfit' | 'blocks unfit committed'
  /** The blocks of a parent run as the other person had them. */
  | 'block order';

export interface MergeNote {
  kind: NoteKind;
  text: string;
  /** Nothing is said of it where two versions are put together before a person's eyes. */
  unsaid?: true;
  /** Of what does not fit: only the part that neither of the two versions had by itself. None when all of it was there. */
  caused?: string[];
  /** Of what does not fit in the software blocks: the `key` of blocks/merged.ts, to see later whether it still holds. */
  block?: string;
}
export const noted = (kind: NoteKind, texts: string[]): MergeNote[] => texts.map((text) => ({ kind, text }));
