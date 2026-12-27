import { useState, type ReactNode } from 'react';
import type { Column } from '../../../core/bindings/columns';
import type { Many } from '../../../core/bindings/edit';
import { writeNames } from '../../../core/bindings/entry';
import { enterCell } from '../../../core/bindings/quickEntry';
import type { GridRow } from '../../../core/bindings/rows';
import type { Name } from '../../../core/bindings/waiting';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { KeyPicker, type Asked } from './KeyPicker';
import { namesChanged, useSaid } from './useSaid';

/** A cell that a name is entered in: the paths that it stands for, one or several, and its column. */
export interface EntryAt { rows: GridRow[]; column: Column }

/**
 * What an entry in a cell does, wherever the cell is: on Signal bindings, on the page of an LRU or on that of an endpoint.
 * It is written, refused with the reason, or asked about where it begins with a key that no endpoint has. It is not
 * bound to an LRU, or to the columns of a page.
 */
export function useNameEntry({ view, all, typed, onTaken, onElsewhere, onAnswered }: {
  /** Under which key the last refusal is kept while the folder is open. */
  view: string;
  /** Every column, also those that the page does not show. */
  all: Column[];
  /** Whether a new name is given the type that the ICD says. */
  typed?: boolean;
  /** After an edit counts. `changed` is false where it was the same as before. */
  onTaken: (at: EntryAt, field: string, changed: boolean) => void;
  /** After a name was entered for another column than that of its cell, by its key. */
  onElsewhere: (at: EntryAt, path: string) => void;
  /** After the question about a key was answered or given up: back to the cell. */
  onAnswered: (at: EntryAt) => void;
}) {
  const { project, update } = useProject();
  /** Why the last entry was not taken, in the row that it was for. It stays over a visit to Routing. */
  const [refused, setRefused] = useView<{ row: string; text: string; message?: string } | undefined>(`${view}/refused`, undefined);
  /** An entry in a cell that begins with a key no target has, until a target is chosen. */
  const [asked, setAsked] = useState<Asked & { rows: GridRow[] }>();
  /** What an act on names did. */
  const [status, setStatus] = useSaid();

  const commit = ({ rows, column }: EntryAt, field: string, value: string): boolean => {
    const write = (p: Project) => writeNames(p, rows, column, field, value, typed);
    const made = write(project);
    // The page never refuses without a word.
    setRefused(made.refused === undefined ? undefined : { row: rows[0].key, text: `${value} was not taken. ${made.refused}` });
    if (made.refused !== undefined) return false;
    update((p) => write(p).project ?? p);
    setStatus('');
    onTaken({ rows, column }, field, made.project !== project);
    return true;
  };
  const enter = ({ rows, column }: EntryAt, text: string) => {
    const [row] = rows;
    const entry = enterCell(project, all, row, column, text);
    if (entry.unknown !== undefined) {
      setAsked({ rows, row, column, text, prefix: entry.unknown, path: entry.path });
      return;
    }
    setAsked(undefined);
    if (!entry.column) return;
    if (entry.refused !== undefined) return setRefused({ row: row.key, text: `${text} was not taken. ${entry.refused}` });
    const at = { rows, column: entry.column };
    if (commit(at, entry.column.fields[0].key, entry.path) && entry.column !== column) onElsewhere(at, entry.path);
  };
  const answered = (to?: { column: Column; path: string }) => {
    if (!asked) return;
    const { rows, column } = asked;
    setAsked(undefined);
    if (to && commit({ rows, column: to.column }, to.column.fields[0].key, to.path) && to.column !== column) onElsewhere({ rows, column: to.column }, to.path);
    onAnswered({ rows, column });
  };
  /** Why an entry would not be taken, before it is made. */
  const refusalOf = ({ rows, column }: EntryAt, text: string): string | undefined => {
    const entry = enterCell(project, all, rows[0], column, text);
    return entry.refused ?? (entry.column && rows.length > 1 ? writeNames(project, rows, entry.column, entry.column.fields[0].key, entry.path, typed).refused : undefined);
  };
  /** One edit of names that wait. */
  const actOnNames = (make: (p: Project) => Many, done: string, of: Name[]): Many => {
    const made = make(project);
    if (made.done) update((p) => make(p).project);
    setStatus([made.done ? `${done}. Undo takes it back.` : '', made.refused].filter(Boolean).join(' '), made.done ? namesChanged(of) : undefined);
    return made;
  };
  const picker: ReactNode = asked && <KeyPicker asked={asked} columns={all} onAnswer={answered} />;
  return { commit, enter, refusalOf, refused, setRefused, asking: asked !== undefined, picker, status, setStatus, actOnNames };
}
