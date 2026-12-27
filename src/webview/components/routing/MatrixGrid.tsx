import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import type { RoleCellId } from '../../../core/roleEdit';
import { Go } from '../../lib/router';
import { pieces, recordAt, type MatrixEntry, type MatrixGroup, type Piece } from '../../lib/routingMatrix';
import type { Device, Message } from '../../../core/model/types';
import './matrix.css';

/**
 * How high rows are and how wide columns can be, in pixels. `detailed` holds a role with its buses, a status and a line under
 * it. `compact` holds a letter and a mark; its columns grow to the width there is, and those of messages stay wide enough for a name.
 */
const SIZES = { detailed: { row: 100, narrow: 132, narrowMessage: 132 }, compact: { row: 36, narrow: 64, narrowMessage: 116 } };
const GROUP = 34;
/** The heading of a definition with several instances. */
const FAMILY = 76;
const COLUMN = 132;
/** Scrolling by less than this draws nothing. */
const STEP = 32;
/** Drawn beyond each edge, so that scrolling does not run into empty space. */
const [SPARE_ROWS, SPARE_COLUMNS] = [4, 2];
/** More cells than this cannot be selected at once: nobody could look through them before the change. */
export const MOST_PICKED = 1000;

export interface MatrixHandle {
  /** Scrolls to a cell, or to the row or column of a message, drawn or not. False when a filter hides it. */
  show(messageId: string, device: string | undefined, focus: boolean): boolean;
}

type FamilyEntry = Extract<MatrixEntry, { family: unknown }>;
/** One message, one device or the heading of a definition: a row or a column, whichever way the matrix is turned. */
interface Line {
  id: string;
  message?: Message;
  family?: FamilyEntry;
  /** Among others of its name: the LRU that publishes it. */
  source?: string;
  device?: Device;
  /** Under the name. */
  note?: string;
  /** The name in full. */
  title: string;
}
type Item = { title: string; count: number } | Line;
const lineOf = (item: Item | undefined) => (item && 'id' in item ? item : undefined);
/** What is selected or in use. '' stands for the heading, and nothing for no choice yet. */
interface Place { message?: string; device?: string }

/**
 * Where to scroll sideways so that a column is seen whole: as little as it takes, and always to the edge of a column, so
 * that the pinned names do not cover part of another. `room` is the width beside the names.
 */
export function columnInView(column: number, now: number, room: number, wide = COLUMN): number {
  const [start, end] = [column * wide, (column + 1) * wide];
  if (now > start) return start;
  return now + room < end ? Math.min(start, Math.ceil((end - room) / wide) * wide) : now;
}

/**
 * The routing matrix. In a large project it draws the rows and columns in view,
 * and the cell in use wherever that is, so the focus is never lost by scrolling.
 * Tab stops at that one cell and the arrow keys move it.
 */
export function MatrixGrid({ groups, devices, transposed, whole, detailed, selected, picked, editing, view, empty, describedBy, called, busesOf, cell, summary, headline, onFold, onSelect, onPick, onToggle, onEscape, ref }: {
  groups: MatrixGroup[];
  devices: Device[];
  transposed: boolean;
  /** Draws everything, with rows as high as they need. */
  whole: boolean;
  /** Cells that hold the buses and the status in words, and not only a letter and a mark. */
  detailed: boolean;
  /** Its row and column are highlighted. */
  selected?: { messageId: string; device?: string };
  picked: (c: RoleCellId) => boolean;
  editing: boolean;
  /** The search, filters and direction. The box goes to the selected cell, or else to its start, when they change. */
  view: string;
  empty: string;
  describedBy: string;
  /** What a message is called where its name does not say which one is meant. */
  called: (m: Message) => string;
  /** The buses an instance is meant for, beside its publisher. */
  busesOf: (m: Message) => string;
  cell: (m: Message, d: Device, tabIndex: number) => ReactNode;
  /** What a device has to do with the instances of a definition. */
  summary: (f: FamilyEntry, d: Device) => ReactNode;
  /** Under the name of a definition: its sources, and what does not arrive. */
  headline: (f: FamilyEntry) => ReactNode;
  onFold: (f: FamilyEntry) => void;
  /** `opened` when it was pressed, and not only moved to. */
  onSelect: (at: { messageId: string; device?: string }, opened: boolean) => void;
  /** The cells between where a selection began and where it was extended to, or how many when they are too many. */
  onPick: (cells: RoleCellId[] | number) => void;
  onToggle: (c: RoleCellId) => void;
  onEscape: () => void;
  ref: Ref<MatrixHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const current = useRef<HTMLTableCellElement>(null);
  const size = SIZES[detailed ? 'detailed' : 'compact'];
  const ROW = size.row;
  const { items, starts, rowOf, across, columnOf } = useMemo(() => {
    const down = devices.map((device): Line => ({ id: device.id, device, title: device.id }));
    /** Columns have no headings of their own, so each names its group. */
    const lineFor = (e: MatrixEntry, title: string): Line => {
      if ('family' in e) return { id: `${title}/${e.family.id}`, family: e, title: `${e.family.name} ${e.family.revisions}` };
      const { message, member } = e;
      if (!member) return { id: message.id, message, note: title || message.id, title: called(message) };
      const revision = member.family.revisions === member.revision ? '' : ` · ${member.revision}`;
      return { id: message.id, message, note: `${message.id}${revision}`, source: member.publisher ?? 'No publisher', title: member.label };
    };
    const items: Item[] = transposed ? down
      : groups.flatMap((g): Item[] => [...(g.title ? [{ title: g.title, count: g.count }] : []), ...g.entries.map((e) => lineFor(e, ''))]);
    const across = transposed ? groups.flatMap((g) => g.entries.map((e) => lineFor(e, g.title))) : down;
    const starts = [0];
    const rowOf = new Map<string, number>();
    items.forEach((item, i) => {
      starts.push(starts[i] + (!('id' in item) ? GROUP : item.family ? FAMILY : ROW));
      if ('id' in item) rowOf.set(item.id, i);
    });
    return { items, starts, rowOf, across, columnOf: new Map(across.map((x, i) => [x.id, i])) };
  }, [groups, devices, transposed, called, ROW]);
  const HEAD = !transposed ? 46 : across.some((x) => x.family) ? FAMILY : 66;

  // What is in view, in steps, so that most scroll events draw nothing.
  const [seen, setSeen] = useState({ top: 0, left: 0, width: 1000, height: 700 });
  const look = () => {
    const el = box.current;
    if (!el) return;
    const now = { top: Math.floor(el.scrollTop / STEP) * STEP, left: Math.floor(el.scrollLeft / STEP) * STEP, width: el.clientWidth || 1000, height: el.clientHeight || 700 };
    setSeen((was) => (was.top === now.top && was.left === now.left && was.width === now.width && was.height === now.height ? was : now));
  };
  useLayoutEffect(() => {
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(look);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const names = seen.width < 600 ? 150 : 240;
  const COL = Math.max(transposed ? size.narrowMessage : size.narrow, Math.min(COLUMN, Math.floor((seen.width - names) / Math.max(1, across.length))));
  const last = items.length - 1;
  // Room after the last column, so that the box can be scrolled to the edge of a column there too.
  const beyond = across.length * COL + names - seen.width;
  const rest = beyond > 0 ? Math.ceil(beyond / COL) * COL - beyond : 0;
  const top = Math.max(0, Math.min(seen.top, starts[items.length] - seen.height));
  const left = Math.max(0, Math.min(seen.left, across.length * COL + names - seen.width));

  /** The cell in use, by ID, so it stays the same when the matrix is turned or filtered. One that is hidden gives way to the first. */
  const [active, setActive] = useState<Place>(() => (selected ? { message: selected.messageId, device: selected.device ?? '' } : {}));
  const firstRow = items.findIndex((x) => 'id' in x);
  const [rowId, columnId] = transposed ? [active.device, active.message] : [active.message, active.device];
  const row = rowId === '' ? -1 : rowOf.get(rowId ?? '') ?? firstRow;
  const column = columnId === '' ? -1 : columnOf.get(columnId ?? '') ?? (across.length ? 0 : -1);
  const placeAt = (r: number, c: number): Place => {
    const [a, b] = [lineOf(items[r])?.id ?? '', across[c]?.id ?? ''];
    return transposed ? { message: b, device: a } : { message: a, device: b };
  };
  /** A place that is a cell or a message, and not the heading of a definition. */
  const familyAt = (r: number, c: number) => (transposed ? across[c]?.family : lineOf(items[r])?.family);
  const pending = useRef(false);

  /** The box can be narrower than when it was last drawn: choosing a cell opens the panel beside it. */
  const aside = (c: number) => { const el = box.current!; if (c >= 0) el.scrollLeft = columnInView(c, el.scrollLeft, (el.clientWidth || seen.width) - names, COL); };

  // Every row and column lies where it would be if all were drawn, so the browser can scroll to the cell in use.
  useLayoutEffect(() => {
    if (!pending.current || !current.current) return;
    pending.current = false;
    (current.current.querySelector<HTMLElement>('a, button') ?? current.current).focus({ preventScroll: true });
    aside(column);
    current.current.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  /** Where a selection of several cells began. */
  const anchor = useRef<Place>(undefined);
  const chosen = ({ message, device }: Place, opened: boolean) => { if (message) onSelect({ messageId: message, ...(device ? { device } : {}) }, opened); };
  const use = (r: number, c: number, extend: boolean) => {
    const from = anchor.current ?? placeAt(row, column);
    pending.current = true;
    setActive(placeAt(r, c));
    if (extend) pick(from, r, c);
    else {
      anchor.current = placeAt(r, c);
      if (!familyAt(r, c)) chosen(anchor.current, false);
    }
  };
  const pick = (from: Place, r: number, c: number) => {
    anchor.current = from;
    const [a, b] = transposed ? [from.device, from.message] : [from.message, from.device];
    const [r0, c0] = [rowOf.get(a ?? '') ?? r, columnOf.get(b ?? '') ?? c];
    const rows = items.slice(Math.max(0, Math.min(r, r0)), Math.max(r, r0) + 1).flatMap((x) => lineOf(x) ?? []).filter((x) => !x.family);
    const columns = across.slice(Math.max(0, Math.min(c, c0)), Math.max(c, c0) + 1).filter((x) => !x.family);
    const count = rows.length * columns.length;
    onPick(count > MOST_PICKED ? count : rows.flatMap((x) => columns.map((y) => ({ messageId: (x.message ?? y.message)!.id, device: (x.device ?? y.device)!.id }))));
  };
  const press = (e: MouseEvent, r: number, c: number) => {
    const at = placeAt(r, c);
    if (familyAt(r, c)) return;
    if (editing && e.shiftKey) { pick(anchor.current ?? at, r, c); return; }
    anchor.current = at;
    if (editing && (e.ctrlKey || e.metaKey) && at.message && at.device) onToggle({ messageId: at.message, device: at.device });
    else chosen(at, true);
  };

  const bring = (r: number, c: number) => {
    const el = box.current!;
    const start = whole ? (el.querySelector<HTMLElement>(`[aria-rowindex="${r + 2}"]`)?.offsetTop ?? HEAD) - HEAD : starts[r];
    const tall = seen.height - HEAD - ROW;
    // What is in view already stays where it is. The rest comes near the top, as the box can reach below the window.
    if (r >= 0 && (el.scrollTop > start || el.scrollTop < start - tall)) el.scrollTop = start - ROW;
    aside(c);
    look();
  };
  /** Row and column of a message and a device, or nothing when either is hidden. Without a device, the heading of the message. */
  const find = (messageId: string, device?: string): [number, number] | undefined => {
    const m = (transposed ? columnOf : rowOf).get(messageId);
    const d = device === undefined ? -1 : (transposed ? rowOf : columnOf).get(device);
    return m === undefined || d === undefined ? undefined : transposed ? [d, m] : [m, d];
  };
  useLayoutEffect(() => {
    box.current!.scrollTop = 0;
    box.current!.scrollLeft = 0;
    const at = selected && find(selected.messageId, selected.device);
    if (at) bring(...at);
  }, [view]);
  useImperativeHandle(ref, () => ({
    show(messageId, device, focus) {
      const at = find(messageId, device);
      if (!at) return false;
      bring(...at);
      pending.current = focus;
      anchor.current = { message: messageId, device: device ?? '' };
      setActive(anchor.current);
      return true;
    },
  }));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { onEscape(); return; }
    if (editing && e.key === ' ' && (e.ctrlKey || e.metaKey)) {
      const { message, device } = placeAt(row, column);
      if (message && device && !familyAt(row, column)) onToggle({ messageId: message, device });
      e.preventDefault();
      return;
    }
    if (e.altKey || e.metaKey || (e.shiftKey && !editing)) return;
    const page = Math.max(1, Math.floor((seen.height - HEAD) / ROW));
    /** Headings of groups are passed over. Above the first row are the headings of the columns. */
    const down = (by: number) => {
      const step = Math.sign(by);
      let [r, n] = [row, Math.abs(by)];
      for (let i = row + step; n > 0 && i >= -1 && i <= last; i += step) if (i === -1 ? Math.abs(by) === 1 : lineOf(items[i])) { r = i; n--; }
      return r;
    };
    const c = Math.min(across.length - 1, Math.max(-1, column + (e.key === 'ArrowRight' ? 1 : -1)));
    if (e.ctrlKey && e.key !== 'Home' && e.key !== 'End') return;
    switch (e.key) {
      case 'ArrowDown': use(down(1), column, e.shiftKey); break;
      case 'ArrowUp': use(down(-1), column, e.shiftKey); break;
      case 'PageDown': use(down(page), column, e.shiftKey); break;
      case 'PageUp': use(down(-page), column, e.shiftKey); break;
      case 'ArrowLeft': case 'ArrowRight': use(row, c, e.shiftKey); break;
      case 'Home': use(e.ctrlKey ? firstRow : row, -1, e.shiftKey); break;
      case 'End': use(e.ctrlKey ? last : row, across.length - 1, e.shiftKey); break;
      default: return;
    }
    e.preventDefault();
  };
  const onFocus = (e: FocusEvent) => {
    const at = e.target.closest('[aria-colindex]');
    if (!at) return;
    const [r, c] = [Number(at.parentElement!.getAttribute('aria-rowindex')) - 2, Number(at.getAttribute('aria-colindex')) - 2];
    if (r !== row || c !== column) setActive(placeAt(r, c));
  };

  const rows = pieces(items.length, whole ? 0 : recordAt(starts, top) - SPARE_ROWS, whole ? last : recordAt(starts, top + seen.height) + SPARE_ROWS, row);
  const columns = pieces(across.length, whole ? 0 : Math.floor(left / COL) - SPARE_COLUMNS, whole ? across.length : Math.floor((left + seen.width - names) / COL) + SPARE_COLUMNS, column);
  const draw = (one: (x: Line, i: number) => ReactNode) => columns.map((x) => ('at' in x ? one(across[x.at], x.at) : <td key={keyOf(x)} className="matrix-gap" aria-hidden="true" />));
  const isActive = (r: number, c: number) => r === row && c === column;
  const stop = (r: number, c: number) => (isActive(r, c) ? 0 : -1);
  const place = (r: number, c: number) => ({ 'aria-colindex': c + 2, ref: isActive(r, c) ? current : undefined });
  // A definition that is folded stands for the message that is selected in it.
  const isLit = (x: Line) => selected !== undefined && (x.message ? x.id === selected.messageId : x.family ? x.family.folded && x.family.messages.some((m) => m.id === selected.messageId) : x.id === selected.device);
  const link = (x: Line, tabIndex: number) => {
    const { family: f, message: m } = x;
    if (f) return <button type="button" className="matrix-fold" aria-expanded={!f.folded} tabIndex={tabIndex} onClick={() => onFold(f)}><span aria-hidden="true">{f.folded ? '▸' : '▾'}</span> {f.family.name} <span className="muted">{f.family.revisions}</span></button>;
    if (!m) return <Go to="devices" param={x.id} tabIndex={tabIndex}>{x.id}</Go>;
    if (x.source === undefined) return <Go to="messages" param={x.id} tabIndex={tabIndex}>{x.title}</Go>;
    return <><Go to="messages" param={x.id} tabIndex={tabIndex} aria-label={x.title}>{x.source}</Go> <span className="secondary">{busesOf(m)}</span></>;
  };
  const under = (x: Line) => (x.family ? headline(x.family) : x.note && <div className="mono muted" style={{ fontWeight: 400 }}>{x.note}</div>);

  return (
    // Drawn within the same frame, or a fast scroll shows empty space.
    <div className="matrix-box" data-scroll="matrix" ref={box} onScroll={() => flushSync(look)} style={{ scrollPadding: `${HEAD}px 0 16px ${names}px` }}>
      <table
        className="t matrix" role="grid" aria-label="Who sends and who receives" aria-describedby={describedBy} data-compact={whole ? undefined : ''} data-dense={detailed ? undefined : ''}
        aria-readonly={!editing} aria-multiselectable={editing}
        aria-rowcount={(items.length || 1) + 1} aria-colcount={across.length + 1} style={{ width: names + across.length * COL + rest, minWidth: '100%' }} onKeyDown={onKeyDown} onFocus={onFocus}
      >
        <colgroup>
          <col style={{ width: names }} />
          {columns.map((x) => <col key={keyOf(x)} style={{ width: ('at' in x ? 1 : x.to - x.from) * COL }} />)}
          {/* Takes what is left when the columns do not fill the box. */}
          <col />
        </colgroup>
        <thead>
          <tr aria-rowindex={1} style={{ height: HEAD }}>
            <th scope="col" {...place(-1, -1)} tabIndex={stop(-1, -1)}>{transposed ? 'LRU' : 'Logical message'}</th>
            {draw((x, c) => (
              <th key={x.id} scope="col" title={x.title} className={isLit(x) ? 'lit' : undefined} {...place(-1, c)}>
                {link(x, stop(-1, c))}
                {under(x)}
              </th>
            ))}
            <td className="matrix-gap" aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr aria-rowindex={2}><td colSpan={columns.length + 2} className="muted">{empty}</td></tr>}
          {rows.map((piece) => {
            if (!('at' in piece)) return <tr key={keyOf(piece)} aria-hidden="true" style={{ height: starts[piece.to] - starts[piece.from] }}><td className="matrix-gap" colSpan={columns.length + 2} /></tr>;
            const item = items[piece.at];
            const r = piece.at;
            if (!('id' in item)) return <tr key={`group ${item.title}`} className="sig-group" aria-rowindex={r + 2} style={{ height: GROUP }}><th scope="rowgroup" colSpan={columns.length + 2}><span>{item.title} · {item.count}</span></th></tr>;
            return (
              <tr key={item.id} className={isLit(item) ? 'selected' : undefined} aria-rowindex={r + 2} style={whole && detailed ? undefined : { height: item.family ? FAMILY : ROW }}>
                <th scope="row" title={item.title} className={item.source === undefined ? undefined : 'matrix-source'} {...place(r, -1)}>
                  <div>{link(item, stop(r, -1))}</div>
                  {under(item)}
                </th>
                {draw((x, c) => {
                  const family = item.family ?? x.family;
                  if (family) return <td key={x.id} {...place(r, c)} tabIndex={stop(r, c)} className={`matrix-sum${isLit(x) ? ' lit' : ''}`}>{summary(family, (item.device ?? x.device)!)}</td>;
                  const [m, d] = [(item.message ?? x.message)!, (item.device ?? x.device)!];
                  const here = isLit(item) && isLit(x);
                  const many = picked({ messageId: m.id, device: d.id });
                  return (
                    <td
                      key={x.id} {...place(r, c)} aria-selected={here || many} onClick={(e) => press(e, r, c)}
                      className={[isLit(x) && 'lit', here && 'here', many && 'picked'].filter(Boolean).join(' ') || undefined}
                    >
                      {cell(m, d, stop(r, c))}
                    </td>
                  );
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
