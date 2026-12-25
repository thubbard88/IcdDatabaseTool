import { useRef, useState, type KeyboardEvent } from 'react';
import type { Cell } from '../../lib/bindings/cells';
import type { Column } from '../../lib/bindings/columns';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { HINTS } from '../../lib/hints';
import { Go } from '../../lib/router';
import { Hint } from '../Hint';
import { Id } from '../ui';
import { BindingCell } from './BindingCell';
import { DraftInput } from './DraftInput';

/** A cell of the grid: a row, and "signal", "role" or the key of a column. */
export interface At {
  row: string;
  col: string;
}

interface Props {
  device: string;
  rows: ValueRow[];
  columns: Column[];
  /** By row, the cell of each column. */
  cellOf: (row: ValueRow, column: Column) => Cell;
  /** By the key of a column, what the configuration that is shown says of it: "Runs here" or "Records". */
  marks?: Record<string, string>;
  /** The values that each column is open on, where its head counts them. */
  openCount: (column: Column) => number | undefined;
  read: (row: ValueRow, column: Column, field: string) => string;
  chosen?: At;
  onChoose: (at: At) => void;
  onCommit: (row: ValueRow, column: Column, value: string) => void;
  /** Why an entry in a cell would not be taken. */
  refusalOf: (row: ValueRow, column: Column, value: string) => string | undefined;
  /** In a narrow window, where the inspector is a drawer: the way to it from the chosen cell. */
  onProperties?: () => void;
}

/** One row for each value, one column for each target. Arrows move, Enter or F2 edits. */
export function BindingsGrid({ device, rows, columns, cellOf, marks, openCount, read, chosen, onChoose, onCommit, refusalOf, onProperties }: Props) {
  const table = useRef<HTMLTableElement>(null);
  const [editing, setEditing] = useState<At & { seed?: string }>();
  const cols = ['signal', 'role', ...columns.map((c) => c.key)];
  const shown = chosen && rows.some((r) => r.key === chosen.row) && cols.includes(chosen.col) ? chosen : undefined;
  // The one cell that Tab arrives at.
  const stop = shown ?? { row: rows[0]?.key, col: cols[2] };
  const cellAt = (r: number, c: number) => table.current?.tBodies[0]?.rows[r]?.cells[c];
  const same = (a: At | undefined, row: string, col: string) => a?.row === row && a.col === col;

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLTableCellElement>('tbody td, tbody th');
    if (!from || e.altKey) return;
    // Enter on the button of a cell presses it.
    if ((e.key === 'Enter' || e.key === 'F2') && (e.target as HTMLElement).closest('button')) return;
    // Typing in a cell binds for its column.
    const typedIn = columns.find((x) => x.key === cols[from.cellIndex]);
    if (typedIn && e.target === from && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      setEditing({ row: rows[(from.parentElement as HTMLTableRowElement).sectionRowIndex].key, col: typedIn.key, seed: e.key });
      return;
    }
    if (e.shiftKey) return;
    const r = (from.parentElement as HTMLTableRowElement).sectionRowIndex;
    const c = from.cellIndex;
    const whole = e.ctrlKey || e.metaKey;
    const to: Record<string, [number, number]> = {
      ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1],
      Home: [whole ? 0 : r, 0], End: [whole ? rows.length - 1 : r, cols.length - 1],
    };
    if (to[e.key]) {
      e.preventDefault();
      cellAt(...to[e.key])?.focus();
    } else if ((e.key === 'Enter' || e.key === 'F2') && !whole) {
      const column = columns.find((x) => x.key === cols[c]);
      if (column) {
        e.preventDefault();
        setEditing({ row: rows[r].key, col: column.key });
      } else if (e.key === 'Enter' && e.target === from) {
        e.preventDefault();
        from.querySelector('a')?.click();
      }
    }
  };

  const place = (row: string, col: string) => ({
    'data-col': col,
    tabIndex: same(stop, row, col) ? 0 : -1,
    onFocus: () => onChoose({ row, col }),
  });

  const properties = (row: string, col: string) => onProperties && same(shown, row, col) && (
    <button type="button" className="btn bd-props" onClick={(e) => { e.stopPropagation(); onProperties(); }}>Properties</button>
  );

  return (
    <div className="bd-scroll" data-scroll="bindings">
      <table ref={table} className="t bd-grid" role="grid" aria-label={`Signal bindings of ${device}`} onKeyDown={onKeyDown}>
        <thead>
          <tr>
            <th scope="col" className="bd-signal">Signal</th>
            <th scope="col" className="bd-role">Role</th>
            {columns.map((c) => (
              <th key={c.key} scope="col" data-head={c.key}>
                {c.name} {c.mark && <span className="bd-mark">{c.mark}</span>}
                {marks?.[c.key] && <span className="bd-mark runs">{marks[c.key]}</span>}
                {c.apart && <Hint of={HINTS.apartColumn} />}
                {openCount(c) !== undefined && <span className="bd-count">{openCount(c)} unbound</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-row={row.key} data-signal={row.signal.id} data-message={row.messages.map((m) => m.id).join(' ')} className={shown?.row === row.key ? 'selected' : undefined}>
              <th scope="row" className="bd-signal" {...place(row.key, 'signal')}>
                <div><Go to="signals" param={row.signal.id} tabIndex={-1}>{row.signal.name}</Go></div>
                <Id>{row.signal.id}</Id>
                {properties(row.key, 'signal')}
              </th>
              <td className="bd-role" {...place(row.key, 'role')}>
                <span className={'bd-chip ' + (row.role === 'Sends' ? 'sends' : 'receives')}>{row.role}</span>
                {row.from !== undefined && <div className="bd-detail">from {row.from}</div>}
                {properties(row.key, 'role')}
              </td>
              {columns.map((c) => {
                const cell = cellOf(row, c);
                const edits = same(editing, row.key, c.key);
                const words = cell.state === 'needed' || cell.state === 'unneeded' ? 'not bound' : [cell.path, cell.note].filter(Boolean).join(', ');
                return (
                  <td
                    key={c.key} {...place(row.key, c.key)} aria-selected={same(shown, row.key, c.key)}
                    aria-label={edits ? undefined : `${c.name} for ${rowText(row)}: ${words}`}
                    onClick={(e) => {
                      if (edits) return;
                      e.currentTarget.focus();
                      onChoose({ row: row.key, col: c.key });
                      if (!cell.path) setEditing({ row: row.key, col: c.key });
                    }}
                    onDoubleClick={() => setEditing({ row: row.key, col: c.key })}
                  >
                    {edits ? (
                      <DraftInput
                        autoFocus className="bd-in mono" aria-label={`${c.fields[0].label} for ${rowText(row)}`}
                        value={cell.path} seed={editing!.seed} onFocus={editing!.seed === undefined ? (e) => e.target.select() : undefined}
                        refusal={(v) => refusalOf(row, c, v)}
                        onCommit={(v) => onCommit(row, c, v)}
                        onBlurred={() => setEditing(undefined)}
                        onLeave={() => {
                          setEditing(undefined);
                          cellAt(rows.indexOf(row), cols.indexOf(c.key))?.focus();
                        }}
                      />
                    ) : (
                      <>
                        <BindingCell cell={cell} details={c.details.map((f) => read(row, c, f)).filter(Boolean)} />
                        {properties(row.key, c.key)}
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
