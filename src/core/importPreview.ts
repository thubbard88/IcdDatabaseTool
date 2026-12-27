/** What an import would do, as the preview shows it. The same for every kind of file: a place is a text such as "Line 12" or "Signals, row 5". */

export type RowState = 'new' | 'changed' | 'same' | 'conflict' | 'out';

export interface PreviewRow {
  /** Stays the same while the file is, so that leaving a row out holds. */
  key: string;
  kind: string;
  name: string;
  /** What it is known by, such as a permanent ID or a frame ID. */
  id?: string;
  place: string;
  state: RowState;
  /** What happens, one point each. `place` where that is not the place of the row. */
  details: { text: string; place?: string }[];
  /** How many of its cells the project does not take, such as one that cannot be read. */
  refused?: number;
}

/** Something that only a person can decide. */
export interface PreviewConflict {
  key: string;
  kind: string;
  place: string;
  text: string;
  options: { value: string; label: string }[];
  choice?: string;
}

/** What the file holds and the project will not, by kind. */
export interface PreviewNote {
  what: string;
  place: string;
  text: string;
}
