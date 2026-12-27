import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cellReader, readerOf } from '../../../core/bindings/cells';
import { columnsOf, type Column } from '../../../core/bindings/columns';
import { confirmation, copyNameTo, type Confirmed } from '../../../core/bindings/entry';
import type { GridRow } from '../../../core/bindings/rows';
import type { TableCell } from '../../../core/bindings/table';
import { waitingAt, type Waiting, targetOf } from '../../../core/bindings/waiting';
import { useProject } from '../../model/store';
import type { Configuration, Project } from '../../../core/model/types';
import type { At } from '../bindings/BindingsGrid';
import { useConfiguration } from '../bindings/useConfiguration';
import { useDrafts } from '../bindings/useDrafts';
import { useNameEntry, type EntryAt } from '../bindings/useNameEntry';
import type { ActOnNames } from '../bindings/WaitingNames';

/** The box that is open: in which cell, by its first row and its column, and for which field. */
export interface Open extends At { field: string; seed?: string }

/** What the last edit was, and the project as it is with it: the line about it goes with the next edit, and with Undo. */
interface Edit { before: Project; after?: Project; rows: GridRow[]; column: EntryAt['column']; field: string }

/**
 * Entering variables in a table of software variables: on the page of an LRU, for several endpoints, and on that of an
 * endpoint, for many LRUs. It knows neither, only cells. What an entry does is in useNameEntry, as on Signal bindings.
 */
export function useVariableEditing({ view, onElsewhere, only, configuration: given }: {
  /** Under which key the last refusal is kept while the folder is open. */
  view: string;
  /** A name was entered for another endpoint than that of its cell, by the key of that endpoint. */
  onElsewhere?: (target: string) => void;
  /** The one column that the page shows, so that no cell of another is worked out. */
  only?: Column;
  /** In place of the configuration that was chosen, where the page shows another. */
  configuration?: Configuration;
}) {
  const { project, update } = useProject();
  const all = useMemo(() => columnsOf(project), [project]);
  const [chosen] = useConfiguration();
  const configuration = given ?? chosen;
  const cellOf = useMemo(() => (only ? readerOf(project, only, configuration?.id) : cellReader(project, all, configuration?.id)), [project, all, only, configuration?.id]);
  const [open, setOpen] = useState<Open>();
  const [edit, setEdit] = useState<Edit>();
  if (edit && !edit.after && edit.before !== project) setEdit({ ...edit, after: project });
  /** The values that were edited, which stay listed although nothing of them is open any more. */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const drafts = useDrafts();
  const table = useRef<HTMLDivElement>(null);
  /** The cell that gets the focus once it is drawn, after Enter or Escape in its box. */
  const wanted = useRef<At & { value: string }>(undefined);

  const say = (rows: GridRow[], column: EntryAt['column'], field: string) => {
    setEdit({ before: project, rows, column, field });
    setKept((had) => new Set([...had, rows[0].value]));
  };
  const entry = useNameEntry({
    view, all, typed: true,
    onTaken: ({ rows, column }, field, changed) => { if (changed) say(rows, column, field); },
    onElsewhere: ({ rows: [row], column }) => { onElsewhere?.(column.target); wanted.current = { row: row.key, value: row.value, col: column.key }; },
    onAnswered: ({ rows: [row], column }) => { wanted.current ??= { row: row.key, value: row.value, col: column.key }; },
  });

  useLayoutEffect(() => {
    const to = wanted.current;
    if (!to || open) return;
    // The question about a key has the focus.
    if (entry.asking) { wanted.current = undefined; return; }
    const at = (name: string, value: string) => `[data-${name}="${CSS.escape(value)}"]`;
    // The next thing to do is there: the other path of the same signal.
    const el = table.current?.querySelector<HTMLElement>(`${at('value', to.value)}${at('col', to.col)} [data-too]`) ?? table.current?.querySelector<HTMLElement>(`${at('row', to.row)}${at('col', to.col)} button`);
    if (!el) return;
    wanted.current = undefined;
    el.focus();
  });

  /** Enter or Escape in the box of a cell. The focus leaves it here, which is when what is typed counts. */
  const leave = ({ rows: [row], column }: TableCell) => {
    wanted.current = { row: row.key, value: row.value, col: column.key };
    setOpen(undefined);
    table.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(row.key)}"][data-col="${CSS.escape(column.key)}"]`)?.focus();
  };
  const useToo = (from: GridRow, cell: TableCell) => {
    const [to] = cell.rows;
    const made = copyNameTo(project, from, to, cell.column);
    if (made.refused !== undefined) { entry.setRefused({ row: to.key, text: `It was not taken. ${made.refused}` }); return; }
    update((p) => copyNameTo(p, from, to, cell.column).project ?? p);
    entry.setRefused(undefined);
    entry.setStatus('');
    say(cell.rows, cell.column, cell.column.fields[0].key);
    wanted.current = { row: to.key, value: to.value, col: cell.column.key };
  };
  const act: ActOnNames = (make, done, of, to) => {
    const made = entry.actOnNames(make, done, of);
    setEdit(undefined);
    const column = to && all.find((c) => c.target === to.target);
    if (made.done && column) table.current?.focus();
  };
  /** The names of a signal, for one endpoint, that are on no path. */
  const waitingFor = (cell: TableCell): Waiting[] => waitingAt(project, cell.rows[0].value).filter((x) => targetOf(x.record) === cell.column.target);
  const confirmed: Confirmed | undefined = edit?.after === project ? confirmation(project, edit.rows, edit.column, edit.field) : undefined;

  return { project, all, configuration, cellOf, open, setOpen, leave, useToo, act, waitingFor, confirmed, edited: edit?.after === project ? edit.rows[0].value : undefined, kept, setKept, drafts, table, ...entry };
}
export type VariableEditing = ReturnType<typeof useVariableEditing>;
