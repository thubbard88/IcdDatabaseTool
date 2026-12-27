import type { Project } from '../../../core/model/types';
import type { Released } from '../../../core/editSignals';
import { definitionChanges } from '../../../core/instances/sharedChange';
import { reachOf } from '../../../core/instances/preview';
import { deviceName } from '../../../core/instances/values';
import { designOfStored, keptToShow } from '../../../core/stored/records';

/** What an edit of many rows would do, before it is made (issue 411). Every table shows it in the same preview. */

export interface PlanCell {
  /** Its heading in the table. */
  column: string;
  before: string;
  after: string;
  /** Behind both values, so that nobody has to guess it. */
  unit?: string;
  /** Why the value cannot be taken. */
  problem?: string;
}
export interface PlanRow {
  key: string;
  name: string;
  cells: PlanCell[];
  /** Why nothing of the row can be changed. It is left as it is, and stops nothing. */
  readOnly?: string;
  /** What happens with it, when more happens than that a value is changed. */
  note?: string;
  /** A filter hides it. */
  hidden?: boolean;
}
export interface SharedRevision { id: string; name: string; lrus: string[] }
export interface Plan {
  /** After the edit. The same as before while anything is invalid or nothing changes. */
  project: Project;
  rows: PlanRow[];
  /** What of the entry has no place, so that nothing is dropped without a word. */
  notes: string[];
  /** Released messages that hold some of the signals, with where the change can go instead. */
  released?: Released;
}

export type RowState = 'invalid' | 'readOnly' | 'change' | 'same';
export const stateOf = (r: PlanRow): RowState => (r.readOnly ? 'readOnly' : r.cells.some((c) => c.problem) ? 'invalid' : r.cells.some((c) => c.after !== c.before) ? 'change' : 'same');
const ORDER: RowState[] = ['invalid', 'change', 'readOnly', 'same'];

/** The rows as the preview lists them, with what stops the edit first and then what is written, and how many there are of each. */
export function sorted(rows: PlanRow[]): { rows: PlanRow[]; count: Record<RowState, number>; keys: Record<RowState, string[]> } {
  const by: Record<RowState, PlanRow[]> = { invalid: [], readOnly: [], change: [], same: [] };
  for (const r of rows) by[stateOf(r)].push(r);
  const of = <T,>(make: (xs: PlanRow[]) => T) => Object.fromEntries(ORDER.map((k) => [k, make(by[k])])) as Record<RowState, T>;
  return { rows: ORDER.flatMap((k) => by[k]), count: of((xs) => xs.length), keys: of((xs) => xs.map((x) => x.key)) };
}

/** The shared revisions that the edit changes for every LRU that has them. */
export function sharedRevisions(before: Project, after: Project): SharedRevision[] {
  if (before === after) return [];
  const was = designOfStored(keptToShow(before));
  return definitionChanges(was, designOfStored(keptToShow(after))).shared.map(({ before: r }) => ({ id: r.id, name: `${r.name} ${r.label}`, lrus: reachOf(was, r.id).installations.map((id) => deviceName(was, id)) }));
}
