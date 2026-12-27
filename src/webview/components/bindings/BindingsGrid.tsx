import { useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { columnOf } from '../../lib/bindings/quickEntry';
import { useReadOnly } from '../readOnly/Editing';
import type { Cell } from '../../lib/bindings/cells';
import type { Column } from '../../lib/bindings/columns';
import { isDiscrete, isNoPath, pathRowText, rowText, subjectOf, type GridRow, type PathRow } from '../../lib/bindings/rows';
import { noDiscretes } from '../../lib/bindings/data';
import { HINTS } from '../../lib/hints';
import { Go } from '../../lib/router';
import { Hint } from '../Hint';
import { Id } from '../ui';
import { BindingCell } from './BindingCell';
import { DraftInput } from './DraftInput';
import { boxAt } from './useDrafts';
import { useDrawn, type Line } from './useDrawn';
import { PathMaker } from './PathMaker';

/** A cell of the grid: a row, and "signal", "role" or the key of a column. */
export interface At {
  row: string;
  col: string;
}

interface Props {
  device: string;
  /** One for each path, those of one signal together where they are grouped. */
  rows: GridRow[];
  /** Whether the paths of a signal stand under its name. */
  grouped: boolean;
  columns: Column[];
  /** By row, the cell of each column. */
  cellOf: (row: GridRow, column: Column) => Cell;
  /** By the key of a column, what the configuration that is shown says of it: "Runs here" or "Records". */
  marks?: Record<string, string>;
  /** What each column has open: paths without a name that need one, where its head counts them, and names without a path. */
  openCount: (column: Column) => { unbound?: number; /** The same with a signal that is sent on several paths as one, as the page of the LRU counts. */ toName?: number; waiting: number };
  read: (row: GridRow, column: Column, field: string) => string;
  /** What stands at the head of a signal: its names that are not assigned to a path. */
  notice: (row: GridRow) => ReactNode;
  chosen?: At;
  onChoose: (at: At) => void;
  onCommit: (row: GridRow, column: Column, value: string) => void;
  /** A column that was copied from a spreadsheet, for the cells of these rows in one column. One edit. */
  onPasteColumn?: (rows: GridRow[], column: Column, values: string[]) => void;
  /** Why an entry in a cell would not be taken. */
  refusalOf: (row: GridRow, column: Column, value: string) => string | undefined;
  /** Where nothing can be entered, since the row has no path. */
  onNoPath: (row: PathRow) => void;
  /** In a narrow window, where the inspector is a drawer: the way to it from the chosen cell. */
  onProperties?: () => void;
}

type Item = { kind: 'head'; row: GridRow; notice: ReactNode } | { kind: 'row'; row: GridRow; index: number };
const lineOf = (x: Item) => (x.kind === 'head' ? `head ${x.row.value}` : x.row.key);

/** One row for each path, one column for each target. Arrows move, Enter or F2 edits. */
export function BindingsGrid({ device, rows, grouped, columns, cellOf, marks, openCount, read, notice, chosen, onChoose, onCommit, onPasteColumn, refusalOf, onNoPath, onProperties }: Props) {
  const readOnly = useReadOnly();
  const table = useRef<HTMLTableElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const [editing, setEditing] = useState<At & { seed?: string }>();
  const cols = ['signal', 'role', ...columns.map((c) => c.key)];
  const shown = chosen && rows.some((r) => r.key === chosen.row) && cols.includes(chosen.col) ? chosen : undefined;
  // The one cell that Tab arrives at.
  const stop = shown ?? { row: rows[0]?.key, col: cols[2] };
  const same = (a: At | undefined, row: string, col: string) => a?.row === row && a.col === col;

  const items: Item[] = [];
  rows.forEach((row, index) => {
    if (row.value !== rows[index - 1]?.value) {
      const said = notice(row);
      if (grouped || said) items.push({ kind: 'head', row, notice: said });
    }
    items.push({ kind: 'row', row, index });
  });
  const lines = useMemo(() => items.map((x): Line => ({ key: lineOf(x), height: x.kind === 'row' ? 50 : x.notice ? 110 : 42 })), [items.map((x) => (x.kind === 'head' && x.notice ? '!' : '') + lineOf(x)).join('\n')]);
  const drawn = useDrawn(lines, body, [stop.row, editing?.row]);

  /** A cell that is not drawn yet, to go to once it is. */
  const pending = useRef<At>(undefined);
  const nodeOf = ({ row, col }: At) => body.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(row)}"] > [data-col="${CSS.escape(col)}"]`);
  const go = (r: number, c: number) => {
    const at = rows[r] && cols[c] !== undefined ? { row: rows[r].key, col: cols[c] } : undefined;
    if (!at) return;
    const el = nodeOf(at);
    if (el) return el.focus();
    pending.current = at;
    onChoose(at);
  };
  useLayoutEffect(() => {
    const el = pending.current && nodeOf(pending.current);
    if (!el) return;
    pending.current = undefined;
    el.focus();
    el.scrollIntoView?.({ block: 'nearest' });
  });
  const edit = (row: GridRow, col: string, seed?: string) => (isDiscrete(row) && noDiscretes(columns.find((c) => c.key === col)!.target) ? undefined : isNoPath(row) ? onNoPath(row as PathRow) : setEditing({ row: row.key, col, ...(seed === undefined ? {} : { seed }) }));

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLTableCellElement>('tbody [data-col]');
    if (!from || e.altKey) return;
    // Enter on the button of a cell presses it.
    if ((e.key === 'Enter' || e.key === 'F2') && (e.target as HTMLElement).closest('button')) return;
    const r = rows.findIndex((x) => x.key === (from.parentElement as HTMLElement).dataset.row);
    const c = cols.indexOf(from.dataset.col!);
    if (r < 0) return;
    // Typing in a cell binds for its column, at that path.
    const column = columns.find((x) => x.key === cols[c]);
    if (column && e.target === from && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      edit(rows[r], column.key, e.key);
      return;
    }
    if (e.shiftKey) return;
    const whole = e.ctrlKey || e.metaKey;
    const to: Record<string, [number, number]> = {
      ArrowUp: [r - 1, c], ArrowDown: [r + 1, c], ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1],
      Home: [whole ? 0 : r, 0], End: [whole ? rows.length - 1 : r, cols.length - 1],
    };
    if (to[e.key]) {
      e.preventDefault();
      go(...to[e.key]);
    } else if ((e.key === 'Enter' || e.key === 'F2') && !whole) {
      if (column) {
        e.preventDefault();
        edit(rows[r], column.key);
      } else if (e.key === 'Enter' && e.target === from) {
        e.preventDefault();
        from.querySelector('a')?.click();
      }
    }
  };

  /** The cell of a target that an event is in, by the number of its row. */
  const cellAt = (e: { target: EventTarget }) => {
    const from = (e.target as HTMLElement).closest<HTMLTableCellElement>('tbody [data-col]');
    if (!from) return undefined;
    const r = rows.findIndex((x) => x.key === (from.parentElement as HTMLElement).dataset.row);
    const column = columns.find((x) => x.key === from.dataset.col);
    return r < 0 || !column ? undefined : { r, column, from };
  };
  const nameless = (row: GridRow, column: Column) => !cellOf(row, column).path && !isNoPath(row) && !(isDiscrete(row) && noDiscretes(column.target));
  // Tab goes down the column to the next cell that has no name, also out of the box of a cell. With none left it goes on as usual.
  const onTab = (e: KeyboardEvent<HTMLTableElement>) => {
    const at = e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey ? cellAt(e) : undefined;
    const next = at ? rows.findIndex((row, i) => i > at.r && nameless(row, at.column)) : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    go(next, cols.indexOf(at!.column.key));
  };
  const onPaste = (e: ClipboardEvent<HTMLTableElement>) => {
    const at = cellAt(e);
    if (!at || readOnly || !onPasteColumn) return;
    const lines = columnOf(e.clipboardData.getData('text'));
    // One entry in the box of a cell is a paste as in any box.
    if (lines.length < 2 && (e.target !== at.from || !lines[0])) return;
    e.preventDefault();
    if (e.target !== at.from) {
      setEditing(undefined);
      at.from.focus();
    }
    onPasteColumn(rows.slice(at.r, at.r + lines.length), at.column, lines);
  };

  const place = (row: string, col: string) => ({
    'data-col': col,
    tabIndex: same(stop, row, col) ? 0 : -1,
    onFocus: () => onChoose({ row, col }),
  });
  const properties = (row: string, col: string) => onProperties && same(shown, row, col) && (
    <button type="button" className="btn bd-props" onClick={(e) => { e.stopPropagation(); onProperties(); }}>Properties</button>
  );

  const pathOf = (row: GridRow) => (isDiscrete(row)
    ? <span className="bd-where mono">{row.where}</span>
    : row.path
    ? <Go to="routing" param={row.path.messageId} target={{ realization: row.path.transmission, [row.role === 'Sends' ? 'publisher' : 'receiver']: row.device }} tabIndex={-1} className="bd-where mono" title="Show its route">{row.where}</Go>
    : <span className="bd-where"><span className="muted">No path yet</span> <PathMaker row={row} tabIndex={-1} /></span>);
  const subject = (row: GridRow) => (
    <Go to={isDiscrete(row) ? 'discretes' : 'signals'} param={subjectOf(row).id} tabIndex={-1}>{subjectOf(row).name}</Go>
  );
  const head = ({ row, notice: said }: Extract<Item, { kind: 'head' }>) => (
    <tr key={`head ${row.value}`} className="bd-head" data-line={`head ${row.value}`}>
      <th scope="rowgroup" colSpan={cols.length}>
        <div className="bd-head-of">
          {grouped && <div>{subject(row)}{row.from !== undefined && <span className="secondary"> from {row.from}</span>} <Id>{subjectOf(row).id}</Id></div>}
          {said}
        </div>
      </th>
    </tr>
  );
  const line = ({ row, index }: Extract<Item, { kind: 'row' }>) => (
    <tr key={row.key} data-line={row.key} data-row={row.key} data-place={`binding ${row.key}`} data-signal={row.signal?.id} data-message={row.messages.map((m) => m.id).join(' ')} aria-rowindex={drawn && index + 2} className={[shown?.row === row.key ? 'selected' : '', grouped ? 'bd-under' : ''].filter(Boolean).join(' ') || undefined}>
      <th scope="row" className="bd-signal" {...place(row.key, 'signal')}>
        {grouped ? <span className="sr-only">{rowText(row)}, </span> : (
          <>
            <div>{subject(row)}</div>
            <Id>{subjectOf(row).id}</Id>
          </>
        )}
        <div>{pathOf(row)}</div>
        {properties(row.key, 'signal')}
      </th>
      <td className="bd-role" {...place(row.key, 'role')}>
        <span className={'bd-chip ' + (row.role === 'Sends' ? 'sends' : 'receives')}><span className="bd-chip-icon" aria-hidden="true">{row.role === 'Sends' ? '↑' : '↓'}</span><span className="bd-chip-word">{row.role}</span></span>
        {!grouped && row.from !== undefined && <div className="bd-detail">from {row.from}</div>}
        {properties(row.key, 'role')}
      </td>
      {columns.map((c) => {
        const cell = cellOf(row, c);
        const edits = same(editing, row.key, c.key);
        const words = isNoPath(row) ? [cell.path, 'no path yet'].filter(Boolean).join(', ') : cell.state === 'needed' || cell.state === 'unneeded' ? 'not bound' : [cell.path, cell.note].filter(Boolean).join(', ');
        return (
          <td
            key={c.key} {...place(row.key, c.key)} aria-selected={same(shown, row.key, c.key)}
            aria-label={edits ? undefined : `${c.name} for ${pathRowText(row)}: ${words}`}
            onClick={(e) => {
              if (edits) return;
              e.currentTarget.focus();
              onChoose({ row: row.key, col: c.key });
              if (!cell.path) edit(row, c.key);
            }}
            onDoubleClick={() => { if (!edits) edit(row, c.key); }}
          >
            {edits ? (
              <DraftInput
                autoFocus className="bd-in mono" aria-label={`${c.fields[0].label} for ${pathRowText(row)}`} place={boxAt(device, row.key, c.key, c.fields[0].key)}
                value={cell.path} seed={editing!.seed} onFocus={editing!.seed === undefined ? (e) => e.target.select() : undefined}
                refusal={(v) => refusalOf(row, c, v)}
                onCommit={(v) => onCommit(row, c, v)}
                onBlurred={() => setEditing(undefined)}
                onLeave={() => {
                  setEditing(undefined);
                  nodeOf({ row: row.key, col: c.key })?.focus();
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
  );
  const drawing = (x: Item) => (x.kind === 'head' ? head(x) : line(x));
  const room = (height: number, key: string) => height > 0 && <tr key={key} aria-hidden="true" className="bd-room"><td colSpan={cols.length} style={{ height }} /></tr>;

  return (
    <div className="bd-scroll" data-scroll="bindings">
      <table ref={table} className="t bd-grid" role="grid" aria-label={`Signal bindings of ${device}`} aria-rowcount={drawn && rows.length + 1} onKeyDownCapture={onTab} onKeyDown={onKeyDown} onPaste={onPaste}>
        <thead>
          <tr>
            <th scope="col" className="bd-signal">Signal and path</th>
            <th scope="col" className="bd-role">Role</th>
            {columns.map((c) => {
              const open = openCount(c);
              return (
                <th key={c.key} scope="col" data-head={c.key}>
                  {c.name} {c.mark && <span className="bd-mark">{c.mark}</span>}
                  {marks?.[c.key] && <span className="bd-mark runs">{marks[c.key]}</span>}
                  {c.apart && <Hint of={HINTS.apartColumn} />}
                  {open.unbound !== undefined && <span className="bd-count" title={open.toName !== undefined && open.toName !== open.unbound ? 'A signal that is sent on several paths is one to name' : undefined}>{open.unbound} unbound{open.toName !== undefined && open.toName !== open.unbound && `, ${open.toName} to name`}</span>}
                  {open.waiting > 0 && <span className="bd-count bd-open">{open.waiting} not assigned</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={body}>
          {!drawn ? items.map(drawing) : (
            // One list, so that a row stays the same element, and a box in it keeps what is typed, as the window moves.
            [...drawn.parts.flatMap((x, i) => [room(x.before, `room ${i}`), ...items.slice(x.from, x.to).map(drawing)]), room(drawn.after, 'room after')]
          )}
        </tbody>
      </table>
    </div>
  );
}
