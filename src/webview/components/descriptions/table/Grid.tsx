import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { beyond, block } from '../../../lib/bulk/names';
import './table.css';

/**
 * One table in which many records are typed at once: a row for each, a box in each cell. Arrows, Enter and Tab move as in
 * a spreadsheet. A block of cells is taken with Shift, and filled from its first row. One that was copied from a
 * spreadsheet is pasted from a cell on to the right and down.
 */

export interface GridColumn<K extends string> {
  key: K;
  label: string;
  /** Value and text of each, for a cell that is chosen from a list. */
  options?: [string, string][];
  /** In characters. A box is wider where its text is longer, so that nothing is cut. */
  width?: number;
  /** Text only, all on one line. */
  oneLine?: boolean;
  /** Text that goes over several lines, in the width there is left. */
  wrap?: boolean;
}
export interface GridCell {
  value: string;
  /** In place of a box, where there is nothing to enter. */
  text?: string;
  problem?: string;
  /** What it was before it was typed over. */
  was?: string;
}
export interface GridRow {
  key: string;
  /** What the row is of, for its head and for the name of each box. */
  name: string;
  head?: ReactNode;
  /** Absent: the table has no ticks. */
  on?: boolean;
  /** What no column stands for. */
  problem?: string;
  /** What is good to know of it, and stops nothing. */
  note?: string;
}
export interface GridEdit<K> { row: string; col: K; value: string }

interface Props<K extends string> {
  label: string;
  first: string;
  columns: GridColumn<K>[];
  rows: GridRow[];
  cell: (row: GridRow, col: K) => GridCell;
  onChange: (edits: GridEdit<K>[]) => void;
  onTick?: (row: string, on: boolean) => void;
  /** The cursor is in the first box when the table opens. */
  begin?: boolean;
  /** Whether what is typed is complete, so that the next row follows. */
  done?: (col: K, value: string, was: string) => boolean;
}

type At = { r: number; c: number };
type Box = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Lines that a text takes in a box that many characters wide. */
const lines = (text: string, wide: number) => text.split('\n').reduce((n, x) => n + Math.max(1, Math.ceil(x.length / wide)), 0);

export function Grid<K extends string>({ label, first, columns, rows, cell, onChange, onTick, begin, done }: Props<K>) {
  const body = useRef<HTMLTableSectionElement>(null);
  const starts = useRef(begin);
  useEffect(() => { if (starts.current) body.current?.querySelector<HTMLElement>('[data-at]')?.focus(); }, []);
  const [from, setFrom] = useState<At>();
  const [to, setTo] = useState<At>();
  const box = (r: number, c: number) => body.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-at="${r} ${c}"]`);
  /** The next box from there that way, as some cells have none. */
  const go = (r: number, c: number, dr: number, dc: number) => {
    for (let y = r + dr, x = c + dc; y >= 0 && y < rows.length && x >= 0 && x < columns.length; y += dr, x += dc) {
      const next = box(y, x);
      if (next) { next.focus(); next.select?.(); return true; }
    }
    return false;
  };
  const span = from && to && {
    r: [Math.min(from.r, to.r), Math.max(from.r, to.r)] as const, c: [Math.min(from.c, to.c), Math.max(from.c, to.c)] as const,
  };
  const taken = (r: number, c: number) => !!span && (span.r[0] !== span.r[1] || span.c[0] !== span.c[1]) && r >= span.r[0] && r <= span.r[1] && c >= span.c[0] && c <= span.c[1];
  const down = !!span && span.r[1] > span.r[0];
  const fill = () => {
    if (!span) return;
    const edits: GridEdit<K>[] = [];
    for (let c = span.c[0]; c <= span.c[1]; c++) {
      const col = columns[c].key;
      const value = cell(rows[span.r[0]], col).value;
      for (let r = span.r[0] + 1; r <= span.r[1]; r++) if (cell(rows[r], col).text === undefined) edits.push({ row: rows[r].key, col, value });
    }
    onChange(edits);
  };

  /** What the last paste did not take. */
  const [left, setLeft] = useState<string[]>([]);
  const onPaste = (e: ClipboardEvent<Box>, r: number, c: number) => {
    const text = e.clipboardData.getData('text');
    // A text of several lines is one value where a box takes such a text.
    if (!text.includes('\t') && (columns[c].wrap || !/[\r\n]./.test(text))) return setLeft([]);
    e.preventDefault();
    const cells = block(text);
    const edits: GridEdit<K>[] = [];
    let closed = 0;
    let unknown = 0;
    cells.slice(0, rows.length - r).forEach((line, y) => line.slice(0, columns.length - c).forEach((value, x) => {
      if (!value) return;
      const [row, col] = [rows[r + y], columns[c + x]];
      if (cell(row, col.key).text !== undefined) { closed += 1; return; }
      const option = col.options?.find(([v, said]) => [v, said].some((o) => o.toLowerCase() === value.toLowerCase()))?.[0];
      if (col.options && option === undefined) { unknown += 1; return; }
      edits.push({ row: row.key, col: col.key, value: option ?? value });
    }));
    onChange(edits);
    setLeft([
      ...beyond(cells, rows.length - r, columns.length - c),
      ...(closed ? [`${closed === 1 ? '1 pasted value is' : `${closed} pasted values are`} for a cell that takes none.`] : []),
      ...(unknown ? [`${unknown === 1 ? '1 pasted value is' : `${unknown} pasted values are`} none of the choices.`] : []),
    ]);
  };

  const onKeyDown = (e: KeyboardEvent<Box>, r: number, c: number) => {
    if (e.altKey || e.nativeEvent.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); return fill(); }
    if (e.ctrlKey || e.metaKey) return;
    const input = e.currentTarget instanceof HTMLSelectElement ? undefined : e.currentTarget;
    // The arrows move in the text first, and leave the box at its end, or when all of it is marked.
    const all = !!input && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const edge = (end: boolean) => !!input && (all || (input.selectionStart === input.selectionEnd && input.selectionStart === (end ? input.value.length : 0)));
    const vertical = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (e.shiftKey && (vertical || ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && edge(e.key === 'ArrowRight')))) {
      e.preventDefault();
      const at = to ?? { r, c };
      setFrom(from ?? { r, c });
      setTo({ r: Math.max(0, Math.min(rows.length - 1, at.r + vertical)), c: Math.max(0, Math.min(columns.length - 1, at.c + (vertical ? 0 : e.key === 'ArrowLeft' ? -1 : 1))) });
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); go(r, c, e.shiftKey ? -1 : 1, 0); } else if (vertical && input) { e.preventDefault(); go(r, c, vertical, 0); } else if ((e.key === 'ArrowLeft' && edge(false)) || (e.key === 'ArrowRight' && edge(true))) {
      if (go(r, c, 0, e.key === 'ArrowLeft' ? -1 : 1)) e.preventDefault();
    }
  };

  return (
    <>
      <div className="tbl-box">
        <table className="t tbl" aria-label={label}>
          <thead><tr>
            {onTick && <th scope="col"><input type="checkbox" aria-label="All rows" checked={rows.every((x) => x.on)} onChange={(e) => rows.forEach((x) => onTick(x.key, e.target.checked))} /></th>}
            <th scope="col">{first}</th>
            {columns.map((x) => <th scope="col" key={x.key} className={x.wrap ? 'tbl-wrap' : undefined}>{x.label}</th>)}
          </tr></thead>
          <tbody ref={body}>
            {rows.map((row, r) => (
              <tr key={row.key} data-row={row.key} className={row.on === false ? 'tbl-off' : undefined}>
                {onTick && <td><input type="checkbox" aria-label={`Include ${row.name}`} checked={!!row.on} onChange={(e) => onTick(row.key, e.target.checked)} /></td>}
                <th scope="row">{row.head ?? row.name}{row.note && <div className="muted tbl-why">{row.note}</div>}{row.problem && <div className="error tbl-why" role="alert">{row.problem}</div>}</th>
                {columns.map((col, c) => {
                  const x = cell(row, col.key);
                  if (x.text !== undefined) return <td key={col.key} data-col={col.key} className={taken(r, c) ? 'tbl-taken' : undefined}><span className="muted" style={col.oneLine ? { whiteSpace: 'nowrap' } : undefined}>{x.text}</span></td>;
                  const about = {
                    'data-at': `${r} ${c}`, 'aria-label': `${col.label} of ${row.name}`, 'aria-invalid': !!x.problem, title: x.problem, value: x.value,
                    onKeyDown: (e: KeyboardEvent<Box>) => onKeyDown(e, r, c),
                    onPaste: (e: ClipboardEvent<Box>) => onPaste(e, r, c),
                    onFocus: () => { setFrom({ r, c }); setTo({ r, c }); },
                    onMouseDown: (e: { shiftKey: boolean; preventDefault: () => void }) => { if (e.shiftKey && from) { e.preventDefault(); setTo({ r, c }); } },
                  };
                  return (
                    <td key={col.key} data-col={col.key} className={taken(r, c) ? 'tbl-taken' : undefined}>
                      {col.options ? (
                        <select {...about} onChange={(e) => onChange([{ row: row.key, col: col.key, value: e.target.value }])}>{col.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
                      ) : col.wrap ? (
                        <textarea
                          {...about} rows={lines(x.value, col.width ?? 28)} autoComplete="off" spellCheck={false}
                          onChange={(e) => onChange([{ row: row.key, col: col.key, value: e.target.value }])}
                        />
                      ) : (
                        <input
                          // The padding and the border of a box are not room for its text.
                          {...about} style={{ width: `calc(${Math.max(col.width ?? 8, x.value.length)}ch + 20px)` }} autoComplete="off" spellCheck={false}
                          onChange={(e) => { onChange([{ row: row.key, col: col.key, value: e.target.value }]); if (done?.(col.key, e.target.value, x.value)) go(r, c, 1, 0); }}
                        />
                      )}
                      {x.was !== undefined && <div className="muted tbl-why">was {x.was}</div>}
                      {x.problem && <div className="error tbl-why" role="alert">{x.problem}</div>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {left.length > 0 && <p className="warn" role="status">{left.join(' ')}</p>}
      {rows.length > 1 && (
        <div className="row">
          <button type="button" className="btn" disabled={!down} title="Copies the first selected row into the other selected rows" onClick={fill}>Fill down</button>
          <span className="muted tbl-keys">Select rows with Shift+↓, then Ctrl+D. Cells from a spreadsheet can be pasted</span>
        </div>
      )}
    </>
  );
}
