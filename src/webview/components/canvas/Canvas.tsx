import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import './canvas.css';

/**
 * A drawing of things and lines in a frame that scrolls: zoom, pan, select, move and join. It knows nothing of what is
 * drawn. The content says what can be done with a part of it by these attributes:
 *
 * - `data-item` and `data-key`: a thing that is selected by a click, and reached by the keyboard.
 * - `data-move`: a thing that can be dragged. Its value is its ID.
 * - `data-for`: the key of the thing that this is a part of, where it lies outside of that, as the words on a line. A click
 *   here gives the keyboard to that thing.
 * - `data-join`: an end from which, or to which, a line can be dragged: "from" or "to". With `data-item`.
 *
 * To pan is to scroll, and to zoom is to change the size of the SVG, so neither draws the content anew.
 */

/**
 * Below this the text is not read well, as on Topology. A drawing opens no smaller. Only one that does not fit at this
 * size can be made smaller, by as much as it takes to show all of it.
 */
export const SMALLEST = 0.75;
/** Below FAR the content shows less, in letters of a size that can be read. Below TINY it has no room even for that. */
const FAR = 0.7;
const TINY = 0.13;
const LARGEST = 2;
/** The frame takes the height of the window that is left under it, and never less than this. Under it stands what the keys do. */
const LEAST_ROOM = 360;
const BELOW = 64;
const STEP = 1.25;
const PAN = 80;
/** How far one arrow key moves a thing, and with Shift. */
export const NUDGE = 10;
const LEAP = 50;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export interface Bounds { x: number; y: number; w: number; h: number }
interface Move { ids: string[]; dx: number; dy: number }

export interface Editor {
  /** What moves when this thing is dragged or moved. Undefined: it cannot be moved. */
  movedWith?: (id: string) => string[] | undefined;
  /** While it moves, for a picture of it. Undefined: put back. */
  onDrag?: (move: Move | undefined) => void;
  /** It was set down. */
  onDrop?: (move: Move) => void;
  onJoin?: (from: string, to: string) => void;
  /** Right click, the menu key or Shift+F10 on a thing. `at` is in the window. `thing` is its `data-key`, or the `data-for`. */
  onMenu?: (id: string, at: { x: number; y: number }, thing?: string) => void;
  /** Any other key on a thing. True when it was used. */
  onKey?: (key: string, id: string, thing: string) => boolean;
}

interface Props extends Editor {
  bounds: Bounds;
  label: string;
  /** What the keys do. */
  hint: string;
  /** The keys of the things, in the order in which the arrows go through them. */
  keys: string[];
  /** The key of what is selected. */
  chosen?: string;
  /** What stays in sight where all of it would be too small to read. Without it, its beginning. */
  around?: Bounds;
  /** Said with the keys, while the names can be read. */
  note?: string;
  /** More controls, beside zoom. */
  bar?: ReactNode;
  /** On the SVG. */
  className?: string;
  /** What Enter opens. */
  opens?: (id: string) => boolean;
  onOpen?: (id: string) => void;
  /** `more`: add to the selection, or take out of it. */
  onSelect: (id: string | undefined, more: boolean) => void;
  children: (now: { tab?: string; focused?: string }) => ReactNode;
}

export function Canvas({ bounds: wanted, label, hint, note, around, keys, chosen, bar, className, opens, onOpen, onSelect, movedWith, onDrag, onDrop, onJoin, onMenu, onKey, children }: Props) {
  const id = useId().replace(/:/g, '');
  const frame = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState<Move>();
  // While something moves, the picture does not shift under it. It only gets wider and higher, so that nothing is cut off.
  const held = useRef(wanted);
  if (!moving) held.current = wanted;
  const { x: left, y: top, w, h } = held.current;
  const bounds = moving ? { x: left, y: top, w: Math.max(w, wanted.x + wanted.w - left), h: Math.max(h, wanted.y + wanted.h - top) } : wanted;

  const [room, setRoom] = useState(LEAST_ROOM);
  const roomNow = () => {
    const el = frame.current;
    return el ? Math.max(LEAST_ROOM, window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - BELOW) : LEAST_ROOM;
  };
  /** The size at which all of this is seen, and no larger than it is. */
  const sizeFor = (what: Bounds) => {
    const el = frame.current;
    if (!el?.clientWidth) return 1;
    return Math.min(1, el.clientWidth / what.w, (roomNow() - 2) / what.h);
  };
  const fitZoom = () => sizeFor(bounds);
  const least = () => Math.min(SMALLEST, fitZoom());
  const within = (z: number) => Math.min(LARGEST, Math.max(least(), z));
  const [zoom, setZoom] = useState(1);
  const [clipped, setClipped] = useState(false);
  const shown = useRef(1);
  /** Where to scroll once the drawing has its new size. */
  const goal = useRef<{ left: number; top: number }>(undefined);
  const scrollTo = (to: { left: number; top: number }) => { if (frame.current) { frame.current.scrollLeft = to.left; frame.current.scrollTop = to.top; } };
  // Else the middle of what is seen stays in the middle.
  useLayoutEffect(() => {
    const el = frame.current;
    const was = shown.current;
    shown.current = zoom;
    const to = goal.current;
    goal.current = undefined;
    if (to) scrollTo(to);
    else if (el && was !== zoom) {
      el.scrollLeft = ((el.scrollLeft + el.clientWidth / 2) * zoom) / was - el.clientWidth / 2;
      el.scrollTop = ((el.scrollTop + el.clientHeight / 2) * zoom) / was - el.clientHeight / 2;
    }
  }, [zoom]);
  const show = (next: number, to = { left: 0, top: 0 }) => {
    setClipped(next > fitZoom());
    if (next === zoom) scrollTo(to);
    else { goal.current = to; setZoom(next); }
  };
  /** All of it. Where that would show nothing, a part that can be read. */
  const fit = () => {
    const all = fitZoom();
    const el = frame.current;
    if (all >= TINY || !el) { show(all); return; }
    if (!around) { show(SMALLEST); return; }
    const z = Math.max(SMALLEST, sizeFor(around));
    show(z, { left: Math.max(0, (around.x + around.w / 2 - bounds.x) * z - el.clientWidth / 2), top: Math.max(0, (around.y + around.h / 2 - bounds.y) * z - el.clientHeight / 2) });
  };
  const by = (factor: number) => setZoom((z) => within(z * factor));

  const [focused, setFocused] = useState<string>();
  // Only one of them is in the Tab order.
  const tab = focused !== undefined && keys.includes(focused) ? focused : chosen ?? keys[0];
  const find = (key: string) => [...(frame.current?.querySelectorAll<SVGGElement>('[data-key]') ?? [])].find((x) => x.dataset.key === key);

  // Fitted when it is opened, as far as it stays readable. An edit does not change the size.
  useLayoutEffect(() => {
    setRoom(roomNow());
    show(Math.max(SMALLEST, fitZoom()));
    const resized = () => setRoom(roomNow());
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // What is selected is brought into view, after the fit has given the drawing its size.
  useEffect(() => {
    const next = requestAnimationFrame(() => { if (chosen) find(chosen)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); });
    return () => cancelAnimationFrame(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen]);

  // React listens to the wheel without being able to stop the page from zooming.
  const limit = useRef(within);
  limit.current = within;
  useEffect(() => {
    const el = frame.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => limit.current(z * Math.exp(-e.deltaY / 300)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const move = (next: Move | undefined) => { setMoving(next); onDrag?.(next); };
  // A drawing that goes away in the middle of a move leaves no picture of it behind.
  const dragged = useRef(onDrag);
  dragged.current = onDrag;
  useEffect(() => () => dragged.current?.(undefined), []);
  // The content moves under the view when its left or upper edge becomes another one. The view goes with it, so that what was set down stays there.
  // A view that stands at the edge with nothing in movement stays there, so that a mark which comes later is not out of sight.
  const edge = useRef({ x: bounds.x, y: bounds.y });
  useLayoutEffect(() => {
    const was = edge.current;
    edge.current = { x: bounds.x, y: bounds.y };
    if (frame.current && was.x !== bounds.x && (moving || frame.current.scrollLeft > 0)) frame.current.scrollLeft += (was.x - bounds.x) * zoom;
    if (frame.current && was.y !== bounds.y && (moving || frame.current.scrollTop > 0)) frame.current.scrollTop += (was.y - bounds.y) * zoom;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bounds.x, bounds.y]);
  const setDown = (next: Move) => { setMoving(undefined); onDrag?.(undefined); if (next.dx || next.dy) onDrop?.(next); };

  /** One press of the pointer: it pans, moves a thing, or draws a line. `start` is in the drawing, so that a scroll or a zoom on the way does no harm. */
  const drag = useRef<{ x: number; y: number; start: { x: number; y: number }; left: number; top: number; moved: boolean; over?: boolean; ids?: string[]; from?: string; at?: Move }>(undefined);
  const [rubber, setRubber] = useState<{ x1: number; y1: number; x2: number; y2: number }>();
  const inDrawing = (x: number, y: number) => {
    const box = frame.current!.querySelector('svg')!.getBoundingClientRect();
    return { x: bounds.x + (x - box.left) / zoom, y: bounds.y + (y - box.top) / zoom };
  };
  const closest = (target: EventTarget, selector: string) => (target as Element).closest<SVGElement>(selector) ?? undefined;
  const itemAt = (target: EventTarget) => closest(target, '[data-item]')?.dataset.item;
  const onPointerDown = (e: PointerEvent) => {
    // A finger scrolls the frame by itself.
    if (e.button !== 0 || e.pointerType === 'touch') { drag.current = undefined; return; }
    // A move by keyboard that was not set down is put back.
    if (moving) move(undefined);
    const from = onJoin ? closest(e.target, '[data-join]')?.dataset.item : undefined;
    const node = closest(e.target, '[data-move]')?.dataset.move;
    drag.current = {
      x: e.clientX, y: e.clientY, start: inDrawing(e.clientX, e.clientY), left: frame.current!.scrollLeft, top: frame.current!.scrollTop, moved: false,
      ...(from !== undefined ? { from } : node !== undefined ? { ids: movedWith?.(node) } : {}),
    };
  };
  const onPointerMove = (e: PointerEvent) => {
    const start = drag.current;
    if (!start || start.over) return;
    // A second button, or one that was let go where nobody saw it, ends the drag.
    if (e.buttons !== 1) { if (start.moved) giveUp(); return; }
    const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    // A line is not held by the frame, so that what is under the pointer is known when it is let go.
    if (!start.moved) { start.moved = true; if (start.from === undefined) frame.current!.setPointerCapture?.(e.pointerId); }
    if (start.from !== undefined) {
      const to = inDrawing(e.clientX, e.clientY);
      setRubber({ x1: start.start.x, y1: start.start.y, x2: to.x, y2: to.y });
    } else if (start.ids) {
      const to = inDrawing(e.clientX, e.clientY);
      start.at = { ids: start.ids, dx: Math.round(to.x - start.start.x), dy: Math.round(to.y - start.start.y) };
      move(start.at);
    } else {
      frame.current!.scrollLeft = start.left - dx;
      frame.current!.scrollTop = start.top - dy;
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const start = drag.current;
    if (!start?.moved || start.over) return;
    start.over = true;
    if (start.at) setDown(start.at);
    if (start.from !== undefined) {
      setRubber(undefined);
      const to = closest(e.target, '[data-join]')?.dataset.item;
      if (to !== undefined && to !== start.from) onJoin!(start.from, to);
    }
  };
  /** Ends a drag and changes nothing. The press goes on until the button is let go, and the click that it then makes is not one. */
  const giveUp = () => { if (drag.current) drag.current.over = drag.current.moved = true; setRubber(undefined); if (moving) move(undefined); };
  const giveUpNow = useRef(giveUp);
  giveUpNow.current = giveUp;
  // Escape ends a drag wherever the keyboard is.
  useEffect(() => {
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current?.moved || drag.current.over) return;
      e.preventDefault();
      e.stopPropagation();
      giveUpNow.current();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, []);

  const onClick = (e: MouseEvent) => {
    // The end of a drag is no click.
    if (drag.current?.moved) { drag.current = undefined; return; }
    onSelect(itemAt(e.target), e.shiftKey || e.ctrlKey || e.metaKey);
    const thing = closest(e.target, '[data-for]')?.dataset.for;
    if (thing !== undefined) find(thing)?.focus({ preventScroll: true });
  };
  const onDoubleClick = (e: MouseEvent) => { const at = itemAt(e.target); if (at !== undefined && opens?.(at)) onOpen?.(at); };
  const onContextMenu = (e: MouseEvent) => {
    // In the middle of a drag it only ends the drag.
    if (drag.current?.moved && !drag.current.over) { e.preventDefault(); giveUp(); return; }
    drag.current = undefined;
    const at = itemAt(e.target);
    if (at === undefined || !onMenu) return;
    e.preventDefault();
    onMenu(at, { x: e.clientX, y: e.clientY }, closest(e.target, '[data-key]')?.dataset.key ?? closest(e.target, '[data-for]')?.dataset.for);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const key = (e.target as Element).getAttribute('data-key') ?? undefined;
    const at = key === undefined ? undefined : itemAt(e.target);
    const arrows = ARROWS[e.key];
    if (moving) {
      // Until it is set down or put back, the keys are for the move. One by the pointer ends with the pointer.
      if (drag.current?.at && !drag.current.over) { e.preventDefault(); return; }
      if (e.key === 'Tab') { move(undefined); return; }
      e.preventDefault();
      const far = e.shiftKey ? LEAP : NUDGE;
      if (arrows) move({ ...moving, dx: moving.dx + arrows[0] * far, dy: moving.dy + arrows[1] * far });
      else if (e.key === 'Enter' || e.key === ' ') setDown(moving);
      else if (e.key === 'Escape') move(undefined);
      return;
    }
    if (at !== undefined && onMenu && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      e.preventDefault();
      const box = (e.target as Element).getBoundingClientRect();
      onMenu(at, { x: box.left, y: box.bottom }, key);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (arrows) {
      e.preventDefault();
      // With Shift, or with no thing at the keyboard, the arrows move the view.
      if (e.shiftKey || !key) { frame.current!.scrollLeft += arrows[0] * PAN; frame.current!.scrollTop += arrows[1] * PAN; return; }
      const next = keys[keys.indexOf(key) + arrows[0] + arrows[1]];
      if (next) find(next)?.focus();
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); by(STEP); }
    else if (e.key === '-') { e.preventDefault(); by(1 / STEP); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
    else if (at !== undefined && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      if (e.key === 'Enter' && opens?.(at)) onOpen?.(at); else onSelect(at, e.shiftKey);
    } else if (at !== undefined && (e.key === 'm' || e.key === 'M')) {
      const ids = movedWith?.(at);
      if (!ids) return;
      e.preventDefault();
      move({ ids, dx: 0, dy: 0 });
    } else if (at !== undefined && onKey?.(e.key, at, key!)) e.preventDefault();
  };

  return (
    <div className="cv">
      <div className="row cv-bar">
        <button type="button" className="btn" onClick={() => by(1 / STEP)} disabled={zoom <= least() + 1e-9}>Zoom out</button>
        <button type="button" className="btn" onClick={() => by(STEP)} disabled={zoom >= LARGEST}>Zoom in</button>
        <button type="button" className="btn" onClick={fit}>Fit</button>
        <span className="secondary" role="status">{Math.round(zoom * 100)} %</span>
        {bar}
      </div>
      <div className="cv-frame">
      {/* Over the drawing, so that it does not push it down while something moves. */}
      {moving && !(drag.current?.at && !drag.current.over) && <p className="cv-moving" role="status">Moving. Arrow keys move, with Shift further. Enter sets it down, Escape puts it back.</p>}
      <div
        ref={frame} className="cv-scroll" style={{ height: room }} role="group" aria-label={label} aria-describedby={`${id}-keys`} tabIndex={0}
        onClick={onClick} onDoubleClick={onDoubleClick} onKeyDown={onKeyDown} onContextMenu={onContextMenu}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={giveUp}
        onPointerLeave={() => { if (drag.current?.from !== undefined) giveUp(); }}
        onFocus={(e) => { const key = (e.target as Element).getAttribute('data-key'); if (key) setFocused(key); }}
      >
        <svg
          className={[zoom < FAR && 'far', zoom < TINY && 'tiny', className].filter(Boolean).join(' ') || undefined} style={{ '--cv-zoom': zoom } as CSSProperties}
          width={bounds.w * zoom} height={bounds.h * zoom} viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}>
          {children({ tab, focused })}
          {rubber && <line className="cv-rubber" {...rubber} />}
        </svg>
      </div>
      </div>
      <p className="secondary cv-keys" id={`${id}-keys`}>
        {hint}
        {clipped && zoom >= SMALLEST && (fitZoom() < TINY
          ? ' All of it would be too small to read, so not all is in sight. Drag or scroll to see the rest.'
          : ' Not all is in sight. Drag or scroll to see the rest, or press Fit.')}
        {zoom >= FAR && note && ` ${note}`}
        {zoom < FAR && ' At this size the names are not shown. Zoom in to read them.'}
      </p>
    </div>
  );
}
