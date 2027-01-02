import { useId, useMemo } from 'react';
import { Canvas, type Editor } from '../canvas/Canvas';
import { Box } from './Box';
import type { Drawing } from './drawing';
import { Key } from './Key';
import { placeLabels } from './labels';
import { Line, LineBox, LineName } from './Line';
import { EdgePort } from './Port';
import './diagram.css';

/** The drawing of one parent on the canvas. */

const HINT = 'Arrow keys go from block to block. Enter opens a parent, Space selects. Shift with an arrow key moves the view; plus, minus and 0 zoom.';
const EDIT_HINT = ' M moves a block, Shift with Space selects several, the menu key or Shift with F10 opens the menu, J joins a line and Delete removes.';

export function BlockDiagram({ drawing, item, marked, editor, label, findings, lineFindings, types, numbers, parents, onSelect, onOpen, onShow, onFinding }: {
  drawing: Drawing;
  /** What is selected: the ID of a block, a port or a line. */
  item?: string;
  /** The blocks that are selected besides. */
  marked: ReadonlySet<string>;
  /** What can be changed here. Empty where nothing can. */
  editor: Editor;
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
  onSelect: (id: string | undefined, more: boolean) => void;
  onOpen: (id: string) => void;
}) {
  const { bounds, boxes, edges, lines } = drawing;
  const placed = useMemo(() => placeLabels(drawing, types, lineFindings), [drawing, types, lineFindings]);
  const arrow = `${useId().replace(/:/g, '')}-arrow`;

  // The order in which the arrow keys go through the drawing: as data flows.
  const keys = [
    ...edges.filter((e) => !e.out).map((e) => `port ${e.id}`),
    ...boxes.map((b) => `block ${b.id}`),
    ...edges.filter((e) => e.out).map((e) => `port ${e.id}`),
    ...lines.map((l) => `line ${l.id}`),
  ];
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);

  return (
    <Canvas
      {...editor} bounds={bounds} label={label} hint={editor.movedWith || editor.onJoin ? HINT + EDIT_HINT : HINT} keys={keys} chosen={chosen}
      className={numbers ? undefined : 'nonumbers'} opens={(id) => parents.has(id)} onOpen={onOpen}
      onSelect={onSelect}
      bar={<>
        <label className="bd-check"><input type="checkbox" checked={types} onChange={(e) => onShow({ types: e.target.checked })} /> Data types</label>
        <label className="bd-check"><input type="checkbox" checked={numbers} onChange={(e) => onShow({ numbers: e.target.checked })} /> Order numbers</label>
        <Key />
      </>}
    >
      {({ tab, focused }) => (
        <g onClick={(e) => {
          const finding = (e.target as Element).closest<SVGGElement>('[data-finding]')?.dataset.finding;
          if (finding !== undefined) { e.stopPropagation(); onFinding(finding); }
        }}>
          <defs>
            <marker id={arrow} orient="auto" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="10" refX="9" refY="5"><path className="bd-head" d="M0 0 L9 5 L0 10 Z" /></marker>
          </defs>
          {lines.map((l) => <Line key={l.id} line={l} arrow={arrow} name={placed.get(l.id)!.name} selected={l.id === item} tab={tab === `line ${l.id}`} />)}
          {drawing.dots.map((p, i) => <circle key={i} className="bd-head" cx={p.x} cy={p.y} r={3} />)}
          {boxes.map((b, i) => (
            <Box key={i} box={b} selected={b.id === item || marked.has(b.id)} tab={tab === `block ${b.id}`} port={b.ports.some((x) => x.id === item) ? item : undefined} finding={findings.get(b.id)} />
          ))}
          {edges.map((e) => <EdgePort key={e.id} port={e} label={e.label} selected={e.id === item} tab={tab === `port ${e.id}`} />)}
          {lines.flatMap((l) => placed.get(l.id)!.boxes.map((box) => <LineBox key={`${l.id} ${box.text}`} id={l.id} box={box} finding={lineFindings.get(l.id)?.id} />))}
          {lines.map((l) => { const { name } = placed.get(l.id)!; return name && (l.id === item || focused === `line ${l.id}`) && <LineName key={l.id} id={l.id} name={name} />; })}
        </g>
      )}
    </Canvas>
  );
}
