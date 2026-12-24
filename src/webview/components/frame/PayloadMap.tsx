import { useRef, useState, type KeyboardEvent } from 'react';
import { columnNumbers, layoutRows, position, type Segment } from '../../lib/layout';
import { fieldKey, isPlaced, type FrameItem, type Placed } from '../../lib/frameSelection';
import type { Layout } from '../../model/types';

/**
 * The payload drawn row by row. A field that crosses a row is several segments
 * with one identity, so choosing any of them selects them all.
 */
export function PayloadMap({ layout, items, selected, onSelect, reversed, label }: {
  layout: Layout; items: FrameItem[]; selected?: string; onSelect: (x: FrameItem) => void; reversed: boolean; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string>();
  const rows = layoutRows(layout, reversed);
  const placed = items.filter(isPlaced);
  const under = (seg: Segment): Placed[] =>
    seg.kind === 'none' ? []
      : seg.kind === 'spare' ? placed.filter((x) => x.kind === 'spare' && seg.start >= x.start && seg.start < x.start + x.len)
      : seg.fields.flatMap((f) => placed.filter((x) => x.kind !== 'spare' && x.key === fieldKey(layout, f)));

  const cells = rows.flatMap((row) => {
    let column = 0;
    return row.segments.map((seg) => {
      const cell = { id: `${row.index}:${seg.start}`, row: row.index, column, seg, here: under(seg) };
      column += seg.span;
      return cell;
    });
  }).filter((c) => c.here.length > 0);
  type Cell = (typeof cells)[number];
  const isOn = (c: Cell) => c.here.some((x) => x.key === selected);
  // One Tab stop for the whole map; the arrow keys move inside it.
  const stop = cells.find((c) => c.id === cursor && (isOn(c) || !cells.some(isOn))) ?? cells.find(isOn) ?? cells[0];

  /** Where fields overlap, choosing the same place again moves to the next of them. */
  const choose = (c: Cell) => onSelect(c.here[(c.here.findIndex((x) => x.key === selected) + 1) % c.here.length]);
  const move = (e: KeyboardEvent, from: Cell) => {
    const at = cells.indexOf(from);
    const middle = from.column + from.seg.span / 2;
    const inRow = (r: number) => cells.find((c) => c.row === r && c.column <= middle && c.column + c.seg.span > middle) ?? cells.find((c) => c.row === r);
    const to = { ArrowLeft: cells[at - 1], ArrowRight: cells[at + 1], ArrowUp: inRow(from.row - 1), ArrowDown: inRow(from.row + 1), Home: cells[0], End: cells[cells.length - 1] }[e.key];
    if (!to) return;
    e.preventDefault();
    if (!isOn(to)) onSelect(to.here[0]);
    box.current?.querySelector<HTMLElement>(`[data-cell="${to.id}"]`)?.focus();
  };

  const wide = layout.perRow > 8;
  const minor = `${100 / layout.perRow}%`;
  const major = layout.major ? `${(100 * layout.major) / layout.perRow}%` : '100%';
  return (
    <div className="scroll-x frame-scroll">
      <div ref={box} role="group" aria-label={label} className={'frame-map' + (wide ? ' wide' : '') + (layout.unit === 'bit' && !wide ? ' bytes' : '')}>
        <div className="frame-row" aria-hidden="true">
          <div className="frame-label mono muted">{layout.unit === 'bit' ? 'Bit' : 'Byte'}</div>
          <div className="frame-cells frame-columns mono muted">
            {columnNumbers(layout, reversed).map((n) => <span key={n}>{layout.unit === 'bit' ? n : `+${n}`}</span>)}
          </div>
        </div>
        {rows.map((row) => (
          <div key={row.index} className="frame-row">
            <div className="frame-label mono muted">
              {/^Byte \d+$/.test(row.label) ? <><span aria-hidden="true">B{row.index}</span><span className="sr-only">{row.label}</span></> : row.label}
            </div>
            <div className="frame-cells">
              {row.segments.map((seg) => {
                const cell = cells.find((c) => c.id === `${row.index}:${seg.start}`);
                if (!cell) return <span key={seg.start} style={{ flex: `${seg.span} 1 0px` }} />;
                const on = isOn(cell);
                const whole = cell.here.find((x) => x.key === selected) ?? cell.here[0];
                const name = cell.here.map((x) => (x.kind === 'spare' ? 'Spare' : x.field.name)).join(' and ');
                const part = position(layout, { start: seg.start, len: seg.span });
                return (
                  <button
                    key={seg.start} type="button" data-cell={cell.id} className={`frame-seg mono ${seg.kind === 'field' ? whole.kind : seg.kind}`}
                    aria-pressed={on} tabIndex={cell === stop ? 0 : -1} title={seg.title}
                    aria-label={`${seg.kind === 'overlap' ? 'Overlap of ' : ''}${name}, ${part}${seg.kind !== 'overlap' && whole.len !== seg.span ? ` of ${position(layout, whole)}` : ''}`}
                    style={{ flex: `${seg.span} 1 0px`, ...(seg.kind === 'field' ? { backgroundColor: seg.field!.color } : {}) }}
                    onClick={() => choose(cell)} onFocus={() => setCursor(cell.id)} onKeyDown={(e) => move(e, cell)}
                  >
                    {on && seg.span * 430 / layout.perRow >= 40 && <span aria-hidden="true">✓&nbsp;</span>}
                    <span className="frame-seg-text">{seg.label}</span>
                  </button>
                );
              })}
              <div aria-hidden="true" className="frame-ticks" style={{ backgroundSize: `${minor} 100%, ${major} 100%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
