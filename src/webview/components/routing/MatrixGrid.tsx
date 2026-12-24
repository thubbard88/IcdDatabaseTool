import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import type { Group } from '../../lib/catalogue';
import { Go } from '../../lib/router';
import { pieces, recordAt, type Piece } from '../../lib/routingMatrix';
import type { Device, Message } from '../../model/types';
import './matrix.css';

/** Holds a role, a status and a line under it. */
const ROW = 100;
const GROUP = 34;
const HEAD = 38;
const COLUMN = 132;
/** Drawn beyond each edge, so that scrolling does not run into empty space. */
const [SPARE_ROWS, SPARE_COLUMNS] = [4, 2];

export interface MatrixHandle {
  /** Scrolls to a cell, or to the row of a message, drawn or not. False when a filter hides it. */
  show(messageId: string, device: string | undefined, focus: boolean): boolean;
}

type Item = { title: string; count: number } | { message: Message };
const messageOf = (item: Item | undefined) => (item && 'message' in item ? item.message : undefined);

/**
 * The matrix of a large project. It draws the rows and columns in view, and the
 * cell in use wherever that is, so the focus is never lost by scrolling. Tab
 * stops at that one cell and the arrow keys move it.
 */
export function MatrixGrid({ groups, devices, selected, view, empty, describedBy, cell, ref }: {
  groups: Group<Message>[];
  devices: Device[];
  /** Message whose row is tinted. */
  selected?: string;
  /** The search and filters. The box goes back to its start when they change. */
  view: string;
  empty: string;
  describedBy: string;
  /** What is in a cell, and whether the inspector shows it. */
  cell: (m: Message, d: Device, tabIndex: number) => { here: boolean; content: ReactNode };
  ref: Ref<MatrixHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLTableCellElement>(null);
  const { items, starts, rowOf } = useMemo(() => {
    const items: Item[] = groups.flatMap((g) => [...(g.title ? [{ title: g.title, count: g.rows.length }] : []), ...g.rows.map((message) => ({ message }))]);
    const starts = [0];
    const rowOf = new Map<string, number>();
    items.forEach((item, i) => {
      starts.push(starts[i] + ('message' in item ? ROW : GROUP));
      if ('message' in item) rowOf.set(item.message.id, i);
    });
    return { items, starts, rowOf };
  }, [groups]);
  const columnOf = useMemo(() => new Map(devices.map((d, i) => [d.id, i])), [devices]);

  // What is in view, in steps, so that most scroll events draw nothing.
  const [seen, setSeen] = useState({ top: 0, left: 0, width: 1000, height: 700 });
  const look = () => {
    const el = box.current;
    if (!el) return;
    const now = { top: Math.floor(el.scrollTop / ROW) * ROW, left: Math.floor(el.scrollLeft / COLUMN) * COLUMN, width: el.clientWidth || 1000, height: el.clientHeight || 700 };
    setSeen((was) => (was.top === now.top && was.left === now.left && was.width === now.width && was.height === now.height ? was : now));
  };
  useLayoutEffect(() => {
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(look);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    box.current!.scrollTop = 0;
    box.current!.scrollLeft = 0;
  }, [view]);

  const names = seen.width < 600 ? 150 : 240;
  const last = items.length - 1;
  const top = Math.max(0, Math.min(seen.top, starts[items.length] - seen.height));
  const left = Math.max(0, Math.min(seen.left, devices.length * COLUMN + names - seen.width));

  /** The cell in use. '' stands for the headings; one that a filter hides gives way to the first. */
  const [active, setActive] = useState<{ message?: string; device?: string }>({});
  const firstRow = items.findIndex((x) => 'message' in x);
  const row = active.message === '' ? -1 : rowOf.get(active.message ?? '') ?? firstRow;
  const column = active.device === '' ? -1 : columnOf.get(active.device ?? '') ?? (devices.length ? 0 : -1);
  const pending = useRef<'focus' | 'inspect'>(undefined);

  // Every row and column lies where it would be if all were drawn, so the browser can scroll to the cell in use.
  useLayoutEffect(() => {
    const what = pending.current;
    pending.current = undefined;
    if (!what || !current.current) return;
    const controls = current.current.querySelectorAll<HTMLElement>('a, button');
    (controls[what === 'inspect' ? controls.length - 1 : 0] ?? current.current).focus({ preventScroll: true });
    current.current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });
  const use = (r: number, c: number) => {
    pending.current = 'focus';
    setActive({ message: messageOf(items[r])?.id ?? '', device: devices[c]?.id ?? '' });
  };

  useImperativeHandle(ref, () => ({
    show(messageId, device, focus) {
      const [r, c] = [rowOf.get(messageId), device === undefined ? -1 : columnOf.get(device)];
      if (r === undefined || c === undefined) return false;
      const el = box.current!;
      const [tall, wide] = [seen.height - HEAD - ROW, seen.width - names - COLUMN];
      // What is in view already stays where it is. The rest comes near the top, as the box can reach below the window.
      if (el.scrollTop > starts[r] || el.scrollTop < starts[r] - tall) el.scrollTop = starts[r] - ROW;
      if (c >= 0 && (el.scrollLeft > c * COLUMN || el.scrollLeft < c * COLUMN - wide)) el.scrollLeft = c * COLUMN - wide / 2;
      look();
      if (focus) pending.current = 'inspect';
      setActive({ message: messageId, device: device ?? '' });
      return true;
    },
  }));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.shiftKey) return;
    const page = Math.max(1, Math.floor((seen.height - HEAD) / ROW));
    /** Headings of groups are passed over. Above the first message are the devices. */
    const down = (by: number) => {
      const step = Math.sign(by);
      let [r, n] = [row, Math.abs(by)];
      for (let i = row + step; n > 0 && i >= -1 && i <= last; i += step) if (i === -1 ? Math.abs(by) === 1 : messageOf(items[i])) { r = i; n--; }
      return r;
    };
    const c = Math.min(devices.length - 1, Math.max(-1, column + (e.key === 'ArrowRight' ? 1 : -1)));
    if (e.ctrlKey && e.key !== 'Home' && e.key !== 'End') return;
    switch (e.key) {
      case 'ArrowDown': use(down(1), column); break;
      case 'ArrowUp': use(down(-1), column); break;
      case 'PageDown': use(down(page), column); break;
      case 'PageUp': use(down(-page), column); break;
      case 'ArrowLeft': case 'ArrowRight': use(row, c); break;
      case 'Home': use(e.ctrlKey ? firstRow : row, -1); break;
      case 'End': use(e.ctrlKey ? last : row, devices.length - 1); break;
      default: return;
    }
    e.preventDefault();
  };
  const onFocus = (e: FocusEvent) => {
    const at = e.target.closest('[aria-colindex]');
    if (!at) return;
    const [r, c] = [Number(at.parentElement!.getAttribute('aria-rowindex')) - 2, Number(at.getAttribute('aria-colindex')) - 2];
    if (r !== row || c !== column) setActive({ message: messageOf(items[r])?.id ?? '', device: devices[c]?.id ?? '' });
  };

  const rows = pieces(items.length, recordAt(starts, top) - SPARE_ROWS, recordAt(starts, top + seen.height) + SPARE_ROWS, row);
  const columns = pieces(devices.length, Math.floor(left / COLUMN) - SPARE_COLUMNS, Math.floor((left + seen.width - names) / COLUMN) + SPARE_COLUMNS, column);
  const across = (draw: (d: Device, i: number) => ReactNode) => columns.map((x) => ('at' in x ? draw(devices[x.at], x.at) : <td key={keyOf(x)} className="matrix-gap" aria-hidden="true" />));
  const isActive = (r: number, c: number) => r === row && c === column;
  const stop = (r: number, c: number) => (isActive(r, c) ? 0 : -1);
  const place = (r: number, c: number) => ({ 'aria-colindex': c + 2, ref: isActive(r, c) ? current : undefined });

  return (
    // Drawn within the same frame, or a fast scroll shows empty space.
    <div className="matrix-box" ref={box} onScroll={() => flushSync(look)} style={{ scrollPadding: `${HEAD}px 0 0 ${names}px` }}>
      <table
        className="t matrix" role="grid" aria-label="Publish / subscribe matrix" aria-describedby={describedBy}
        aria-rowcount={(items.length || 1) + 1} aria-colcount={devices.length + 1} style={{ width: names + devices.length * COLUMN, minWidth: '100%' }} onKeyDown={onKeyDown} onFocus={onFocus}
      >
        <colgroup>
          <col style={{ width: names }} />
          {columns.map((x) => <col key={keyOf(x)} style={{ width: ('at' in x ? 1 : x.to - x.from) * COLUMN }} />)}
          {/* Takes what is left when the devices do not fill the box. */}
          <col />
        </colgroup>
        <thead>
          <tr aria-rowindex={1} style={{ height: HEAD }}>
            <th scope="col" {...place(-1, -1)} tabIndex={stop(-1, -1)}>Logical message</th>
            {across((d, c) => <th key={d.id} scope="col" title={d.id} {...place(-1, c)}><Go to="devices" param={d.id} tabIndex={stop(-1, c)}>{d.id}</Go></th>)}
            <td className="matrix-gap" aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr aria-rowindex={2}><td colSpan={columns.length + 2} className="muted">{empty}</td></tr>}
          {rows.map((x) => {
            if (!('at' in x)) return <tr key={keyOf(x)} aria-hidden="true" style={{ height: starts[x.to] - starts[x.from] }}><td className="matrix-gap" colSpan={columns.length + 2} /></tr>;
            const item = items[x.at];
            if (!('message' in item)) return <tr key={`group ${item.title}`} className="sig-group" aria-rowindex={x.at + 2} style={{ height: GROUP }}><th scope="rowgroup" colSpan={columns.length + 2}><span>{item.title} · {item.count}</span></th></tr>;
            const m = item.message;
            return (
              <tr key={m.id} className={selected === m.id ? 'selected' : undefined} aria-rowindex={x.at + 2} style={{ height: ROW }}>
                <th scope="row" title={m.name} {...place(x.at, -1)}>
                  <div><Go to="messages" param={m.id} tabIndex={stop(x.at, -1)}>{m.name}</Go></div>
                  <div className="mono muted" style={{ fontWeight: 400 }}>{m.id}</div>
                </th>
                {across((d, c) => {
                  const { here, content } = cell(m, d, stop(x.at, c));
                  return <td key={d.id} {...place(x.at, c)} style={here ? { outline: '2px solid var(--accent)', outlineOffset: -2 } : undefined}>{content}</td>;
                })}
                <td className="matrix-gap" aria-hidden="true" />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const keyOf = (x: Piece) => ('at' in x ? x.at : `gap ${x.from}`);
