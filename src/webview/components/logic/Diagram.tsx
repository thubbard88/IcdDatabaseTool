import { memo, useId, useMemo, type ReactNode } from 'react';
import { PORT_HEIGHT, PORT_WIDTH } from '../../../core/blocks/arrange/sizes';
import { Canvas, type Editor } from '../canvas/Canvas';
import type { Drawing, DrawnPort } from '../blocks/drawing';
import { Key } from '../blocks/Key';
import { placeLabels } from '../blocks/labels';
import { ArrowHeads, Line, LineBox, LineName, LineSignal } from '../blocks/Line';
import { EdgePort } from '../blocks/Port';
import type { Mark as Finding } from '../blocks/findings';
import type { DrawnElement, LogicDrawing } from './drawing';
import '../blocks/diagram.css';
import './logic.css';

/** The drawing of one logic block on the canvas. */

const HINT = 'Arrow keys go from element to element. Space selects. Shift with an arrow key moves the view; plus, minus and 0 zoom.';
const EDIT_HINT = ' M moves an element, J goes to where it comes from, the menu key or Shift with F10 opens the menu, and Delete removes.';

function Mark({ port, selected }: { port: DrawnPort; selected: boolean }) {
  const { x, y, out } = port;
  return (
    <g className={`bk-port${selected ? ' selected' : ''}`} data-item={port.id} data-for={out ? undefined : `line ${port.id}`} data-join={out ? 'from' : 'to'}>
      <title>{out ? 'out port' : `in port ${port.name}`}</title>
      {/* A wider part than the small mark takes the pointer, or a press beside the mark would move the element. */}
      <rect className="lg-hit" x={out ? x - 10 : x - 8} y={y - 9} width={out ? 18 : 22 + port.short.length * 6} height={18} />
      <rect className="bk-mark" x={out ? x - 7 : x} y={y - 3.5} width={7} height={7} />
      {port.short && <text x={x + 11} y={y + 4}>{port.short}</text>}
    </g>
  );
}

const Box = memo(function Box({ box, selected, tab, item, finding }: { box: DrawnElement; selected: boolean; tab: boolean; item?: string; finding?: string }) {
  const { width, height } = box;
  const label = finding ? `${box.label}. ${finding}` : box.label;
  // The words stand to the right of the names of the in ports.
  const middle = width / 2 + Math.max(0, ...box.ins.map((p) => p.short.length)) * 3;
  return (
    <g transform={`translate(${box.x} ${box.y})`} className={`bk-item bk-box${selected ? ' selected' : ''}`} data-item={box.id} data-move={box.id} data-key={`element ${box.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
      <title>{label}</title>
      <rect className="bk-frame" width={width} height={height} rx={4} />
      {box.again && <rect className="lg-again" x={3} y={3} width={width - 6} height={height - 6} />}
      <rect className="bk-ring" x={-5} y={-5} width={width + 10} height={height + 10} />
      <g textAnchor="middle" transform={`translate(${middle} ${height / 2})`}>
        <text className="lg-face" y={box.sub ? -2 : 5}>{box.face}</text>
        {box.sub && <text className="bk-small" y={13}>{box.sub}</text>}
      </g>
      {finding && <text className="bk-finding error" x={width / 2} y={height + 13} textAnchor="middle">! Error</text>}
      <text className="bk-far" x={width / 2} y={height / 2} textAnchor="middle" dominantBaseline="central" aria-hidden="true">{box.face.slice(0, 4)}</text>
      {[...box.ins, box.out].map((p) => <Mark key={p.id} port={p} selected={p.id === item} />)}
    </g>
  );
});

export function LogicCanvas({ drawing, item, faults, editor, label, types, onShow, onSelect, over, bar }: {
  drawing: LogicDrawing;
  /** The ID of an element, a port or a line. */
  item?: string;
  /** What is wrong, by the ID of the element or port. */
  faults: ReadonlyMap<string, string>;
  editor: Editor;
  label: string;
  types: boolean;
  onShow: (choice: { types: boolean }) => void;
  onSelect: (id: string | undefined) => void;
  /** For a comparison: drawn over all, and in place of the controls of the editor. */
  over?: ReactNode;
  bar?: ReactNode;
}) {
  const { bounds, elements, edges, lines } = drawing;
  const marks = useMemo(() => new Map(lines.flatMap((l) => {
    const end = /^(.*)\.\d+$/.exec(l.id)?.[1] ?? l.id;
    // A fault of an element is at its box. One of an out port is at its line.
    return faults.has(end) && end === l.id ? [[l.id, [{ id: l.id, rule: 'logic', level: 'Error', text: faults.get(l.id)!.replace(/^Error: /, '') }] satisfies Finding[]] as const] : [];
  })), [lines, faults]);
  const placed = useMemo(() => placeLabels({ boxes: elements, edges, lines } as unknown as Drawing, false, marks), [elements, edges, lines, marks]);
  const arrow = `${useId().replace(/:/g, '')}-arrow`;
  const keys = [
    ...edges.filter((e) => !e.out).map((e) => `port ${e.id}`),
    ...elements.map((b) => `element ${b.id}`),
    ...edges.filter((e) => e.out).map((e) => `port ${e.id}`),
    ...lines.map((l) => `line ${l.id}`),
  ];
  // Damaged data can have an ID twice.
  const seen = new Set<string>();
  const once = (x: { id: string }, i: number) => { const key = seen.has(x.id) ? `${x.id} ${i}` : x.id; seen.add(x.id); return key; };
  const [boxKeys, lineKeys] = [elements.map(once), lines.map(once)];
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);
  return (
    <Canvas
      {...editor} className="bk-drawing" bounds={bounds} label={label} hint={editor.movedWith ? HINT + EDIT_HINT : HINT} keys={keys} chosen={chosen} onSelect={onSelect}
      bar={bar ?? <><label className="bk-check"><input type="checkbox" checked={types} onChange={(e) => onShow({ types: e.target.checked })} /> Data types</label><Key /></>}
    >
      {({ tab, focused }) => (
        <g>
          <ArrowHeads id={arrow} />
          {lines.map((l, i) => <Line key={lineKeys[i]} line={l} arrow={arrow} marks={marks.get(l.id)} selected={l.id === item} tab={tab === `line ${l.id}`} />)}
          {lines.map((l, i) => { const { name } = placed.get(l.id)!; return name?.shown && <LineSignal key={lineKeys[i]} id={l.id} name={name} selected={l.id === item} />; })}
          {drawing.dots.map((p, i) => <circle key={i} className="bk-head" cx={p.x} cy={p.y} r={3} />)}
          {elements.map((b, i) => <Box key={boxKeys[i]} box={b} selected={b.id === item} tab={tab === `element ${b.id}`} item={item} finding={faults.get(b.id)} />)}
          {edges.map((e) => <EdgePort key={e.id} port={e} label={faults.has(e.id) ? `${e.label}. ${faults.get(e.id)}` : e.label} selected={e.id === item} tab={tab === `port ${e.id}`} />)}
          {edges.filter((e) => faults.has(e.id) && !marks.has(e.id)).map((e) => <text key={e.id} className="bk-finding error" x={e.out ? e.x : e.x - PORT_WIDTH} y={e.y + PORT_HEIGHT + 10}>! Error</text>)}
          {lines.flatMap((l, i) => placed.get(l.id)!.boxes.map((box) => <LineBox key={`${lineKeys[i]} ${box.text}`} id={l.id} box={box} />))}
          {lines.map((l, i) => { const { name } = placed.get(l.id)!; return name && (l.id === item || focused === `line ${l.id}`) && <LineName key={lineKeys[i]} id={l.id} name={name} />; })}
          {over}
        </g>
      )}
    </Canvas>
  );
}
