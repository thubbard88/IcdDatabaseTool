import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { Box } from './Box';
import type { Drawing } from './drawing';
import { Key } from './Key';
import { placeLabels } from './labels';
import { Line, LineBox, LineName } from './Line';
import { EdgePort } from './Port';
import './diagram.css';

/**
 * The drawing of one parent, in a frame that scrolls, as Topology has it. To pan is to scroll, and to zoom is to change the
 * size of the SVG, so neither draws a block anew. All clicks and keys are taken here, by the `data-item` of what they hit.
 */

/**
 * Below this the text is not read well, as on Topology. A parent opens no smaller. Only a diagram that does not fit at this
 * size can be made smaller, by as much as it takes to show all of it.
 */
export const SMALLEST = 0.75;
/** Below FAR a box says its number only, in letters of a size that can be read. Below TINY a box has no room for that. */
const FAR = 0.7;
const TINY = 0.13;
const LARGEST = 2;
const STEP = 1.25;
const PAN = 80;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function BlockDiagram({ drawing, item, label, findings, lineFindings, types, numbers, parents, onSelect, onOpen, onShow, onFinding }: {
  drawing: Drawing;
  /** What is selected: the ID of a block, a port or a line. */
  item?: string;
  label: string;
  /** The worst level of the findings about a block, by its ID. */
  findings: ReadonlyMap<string, string>;
  /** And about a line, by its ID. */
  lineFindings: ReadonlyMap<string, { level: string; id: string }>;
  /** Whether lines say their data types, and boxes their order numbers: choices of the person. */
  types: boolean;
  numbers: boolean;
  onShow: (choice: { types?: boolean; numbers?: boolean }) => void;
  onFinding: (id: string) => void;
  /** The blocks that open. */
  parents: ReadonlySet<string>;
  onSelect: (id: string | undefined) => void;
  onOpen: (id: string) => void;
}) {
  const { bounds, boxes, edges, lines } = drawing;
  const placed = useMemo(() => placeLabels(drawing, types, lineFindings), [drawing, types, lineFindings]);
  // The lines of one port have one name, so it is missing only where none of them says it.
  const unnamed = useMemo(() => {
    const named = new Set(lines.filter((l) => placed.get(l.id)!.name?.shown).map((l) => l.from));
    return new Set(lines.filter((l) => l.facts.name !== undefined && !named.has(l.from)).map((l) => l.from)).size;
  }, [lines, placed]);
  const arrow = `${useId().replace(/:/g, '')}-arrow`;
  const frame = useRef<HTMLDivElement>(null);

  /** The size at which all of it is seen, and no larger than it is. */
  const fitZoom = () => {
    const el = frame.current;
    if (!el?.clientWidth) return 1;
    return Math.min(1, el.clientWidth / bounds.w, (window.innerHeight * 0.7) / bounds.h);
  };
  const least = () => Math.min(SMALLEST, fitZoom());
  const within = (z: number) => Math.min(LARGEST, Math.max(least(), z));
  const [zoom, setZoom] = useState(1);
  const [clipped, setClipped] = useState(false);
  const shown = useRef(1);
  // The middle of what is seen stays in the middle.
  useLayoutEffect(() => {
    const el = frame.current;
    const was = shown.current;
    shown.current = zoom;
    if (!el || was === zoom) return;
    el.scrollLeft = ((el.scrollLeft + el.clientWidth / 2) * zoom) / was - el.clientWidth / 2;
    el.scrollTop = ((el.scrollTop + el.clientHeight / 2) * zoom) / was - el.clientHeight / 2;
  }, [zoom]);
  const show = (next: number) => {
    setZoom(next);
    setClipped(next > fitZoom());
    if (frame.current) { frame.current.scrollLeft = 0; frame.current.scrollTop = 0; }
  };
  const fit = () => show(fitZoom());
  const by = (factor: number) => setZoom((z) => within(z * factor));

  // The order in which the arrow keys go through the drawing: as data flows.
  const keys = [
    ...edges.filter((e) => !e.out).map((e) => `port ${e.id}`),
    ...boxes.map((b) => `block ${b.id}`),
    ...edges.filter((e) => e.out).map((e) => `port ${e.id}`),
    ...lines.map((l) => `line ${l.id}`),
  ];
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);
  const [focused, setFocused] = useState<string>();
  // Only one of them is in the Tab order.
  const tab = focused !== undefined && keys.includes(focused) ? focused : chosen ?? keys[0];
  const find = (key: string) => [...(frame.current?.querySelectorAll<SVGGElement>('[data-key]') ?? [])].find((x) => x.dataset.key === key);

  // Fitted when a parent is opened, as far as it stays readable. A selection that the address names is brought into view.
  useLayoutEffect(() => { show(Math.max(SMALLEST, fitZoom())); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [bounds.w, bounds.h]);
  useEffect(() => {
    // After the fit has given the drawing its size.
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

  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean }>(undefined);
  const onPointerDown = (e: PointerEvent) => {
    // A finger scrolls the frame by itself.
    drag.current = e.button === 0 && e.pointerType !== 'touch' ? { x: e.clientX, y: e.clientY, left: frame.current!.scrollLeft, top: frame.current!.scrollTop, moved: false } : undefined;
  };
  const onPointerMove = (e: PointerEvent) => {
    const from = drag.current;
    if (!from || !(e.buttons & 1)) return;
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y];
    if (!from.moved && Math.hypot(dx, dy) < 5) return;
    if (!from.moved) { from.moved = true; frame.current!.setPointerCapture?.(e.pointerId); }
    frame.current!.scrollLeft = from.left - dx;
    frame.current!.scrollTop = from.top - dy;
  };

  const itemAt = (target: EventTarget) => (target as Element).closest<SVGGElement>('[data-item]')?.dataset.item;
  const onClick = (e: MouseEvent) => {
    // The end of a drag is no click.
    if (drag.current?.moved) { drag.current = undefined; return; }
    const finding = (e.target as Element).closest<SVGGElement>('[data-finding]')?.dataset.finding;
    if (finding !== undefined) { onFinding(finding); return; }
    onSelect(itemAt(e.target));
  };
  const onDoubleClick = (e: MouseEvent) => { const id = itemAt(e.target); if (id && parents.has(id)) onOpen(id); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = (e.target as Element).getAttribute('data-key') ?? undefined;
    const arrows = ARROWS[e.key];
    if (arrows) {
      e.preventDefault();
      // With Shift, or with no block at the keyboard, the arrows move the view.
      if (e.shiftKey || !key) { frame.current!.scrollLeft += arrows[0] * PAN; frame.current!.scrollTop += arrows[1] * PAN; return; }
      const next = keys[keys.indexOf(key) + arrows[0] + arrows[1]];
      if (next) find(next)?.focus();
    } else if (e.key === '+' || e.key === '=') { e.preventDefault(); by(STEP); }
    else if (e.key === '-') { e.preventDefault(); by(1 / STEP); }
    else if (e.key === '0') { e.preventDefault(); fit(); }
    else if (key && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      const id = itemAt(e.target)!;
      if (e.key === 'Enter' && parents.has(id)) onOpen(id); else onSelect(id);
    }
  };

  return (
    <div className="bd">
      <div className="row bd-bar">
        <button type="button" className="btn" onClick={() => by(1 / STEP)} disabled={zoom <= least() + 1e-9}>Zoom out</button>
        <button type="button" className="btn" onClick={() => by(STEP)} disabled={zoom >= LARGEST}>Zoom in</button>
        <button type="button" className="btn" onClick={fit}>Fit</button>
        <span className="secondary" role="status">{Math.round(zoom * 100)} %</span>
        <label className="bd-check"><input type="checkbox" checked={types} onChange={(e) => onShow({ types: e.target.checked })} /> Data types</label>
        <label className="bd-check"><input type="checkbox" checked={numbers} onChange={(e) => onShow({ numbers: e.target.checked })} /> Order numbers</label>
        <Key />
      </div>
      <p className="secondary bd-keys" id={`${arrow}-keys`}>
        Arrow keys go from block to block. Enter opens a parent, Space selects. Shift with an arrow key moves the view; plus, minus and 0 zoom.
        {clipped && zoom >= SMALLEST && ' Not all is in sight. Drag or scroll to see the rest, or press Fit.'}
        {zoom >= FAR && unnamed > 0 && ` ${unnamed === 1 ? 'One signal name has' : `${unnamed} signal names have`} no free place. Select the line to read it, or press List.`}
        {zoom < FAR && ' At this size the names are not shown. Zoom in to read them.'}
      </p>
      <div
        ref={frame} className="bd-scroll" role="group" aria-label={label} aria-describedby={`${arrow}-keys`} tabIndex={0}
        onClick={onClick} onDoubleClick={onDoubleClick} onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onFocus={(e) => { const key = (e.target as Element).getAttribute('data-key'); if (key) setFocused(key); }}
      >
        <svg
          className={[zoom < FAR && 'far', zoom < TINY && 'tiny', !numbers && 'nonumbers'].filter(Boolean).join(' ') || undefined} style={{ '--bd-zoom': zoom } as CSSProperties}
          width={bounds.w * zoom} height={bounds.h * zoom} viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}>
          <defs>
            <marker id={arrow} orient="auto" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="10" refX="9" refY="5"><path className="bd-head" d="M0 0 L9 5 L0 10 Z" /></marker>
          </defs>
          {lines.map((l) => <Line key={l.id} line={l} arrow={arrow} name={placed.get(l.id)!.name} selected={l.id === item} tab={tab === `line ${l.id}`} />)}
          {drawing.dots.map((p, i) => <circle key={i} className="bd-head" cx={p.x} cy={p.y} r={3} />)}
          {boxes.map((b, i) => (
            <Box key={i} box={b} selected={b.id === item} tab={tab === `block ${b.id}`} port={b.ports.some((x) => x.id === item) ? item : undefined} finding={findings.get(b.id)} />
          ))}
          {edges.map((e) => <EdgePort key={e.id} port={e} label={e.label} selected={e.id === item} tab={tab === `port ${e.id}`} />)}
          {lines.flatMap((l) => placed.get(l.id)!.boxes.map((box) => <LineBox key={`${l.id} ${box.text}`} id={l.id} box={box} finding={lineFindings.get(l.id)?.id} />))}
          {lines.map((l) => { const { name } = placed.get(l.id)!; return name && (l.id === item || focused === `line ${l.id}`) && <LineName key={l.id} id={l.id} name={name} />; })}
        </svg>
      </div>
    </div>
  );
}
