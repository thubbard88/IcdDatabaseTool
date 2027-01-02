import { useId, useMemo } from 'react';
import { filesSign } from '../../lib/blockSigns';
import { useBlockFiles } from '../../model/blockFiles';
import { useProject } from '../../model/store';
import { blockOfPort } from '../../../core/blocks/find';
import { Canvas, type Editor } from '../canvas/Canvas';
import { Box } from './Box';
import type { Drawing } from './drawing';
import type { Marks } from './findings';
import { Key } from './Key';
import { boundsWith, placeLabels } from './labels';
import { ArrowHeads, Line, LineBox, LineName, LineSignal } from './Line';
import { EdgePort } from './Port';
import './diagram.css';

/** The drawing of one parent on the canvas. */

const HINT = 'Arrow keys go from block to block. Enter opens a parent, a chart or a logic block, Space selects. Shift with an arrow key moves the view; plus, minus and 0 zoom.';
const EDIT_HINT = ' M moves a block, Shift with Space selects several, the menu key or Shift with F10 opens the menu, J joins a line and Delete removes. Ctrl or Command with C, V and D copies, pastes and duplicates.';

export function BlockDiagram({ drawing, item, marked, editor, label, findings, lineFindings, types, numbers, opened, onSelect, onOpen, onShow, onFinding }: {
  drawing: Drawing;
  /** What is selected: the ID of a block, a port or a line. */
  item?: string;
  /** The blocks that are selected besides. */
  marked: ReadonlySet<string>;
  /** What can be changed here. Empty where nothing can. */
  editor: Editor;
  label: string;
  /** The findings about a block, by its ID, and about a line. */
  findings: Marks;
  lineFindings: Marks;
  /** Whether lines say their data types, and boxes their order numbers: choices of the person. */
  types: boolean;
  numbers: boolean;
  onShow: (choice: { types?: boolean; numbers?: boolean }) => void;
  onFinding: (id: string) => void;
  /** The blocks that can be opened. */
  opened: ReadonlySet<string>;
  onSelect: (id: string | undefined, more: boolean) => void;
  onOpen: (id: string) => void;
}) {
  const { project } = useProject();
  const blockFiles = useBlockFiles();
  const { boxes, edges, lines } = drawing;
  const placed = useMemo(() => placeLabels(drawing, types, lineFindings), [drawing, types, lineFindings]);
  const bounds = useMemo(() => boundsWith(drawing.bounds, placed), [drawing, placed]);
  // The lines of one port have one name, so it is missing only where none of them says it.
  const unnamed = useMemo(() => {
    const named = new Set(lines.filter((l) => placed.get(l.id)!.name?.shown).map((l) => l.from));
    return new Set(lines.filter((l) => l.facts.name !== undefined && !named.has(l.from)).map((l) => l.from)).size;
  }, [lines, placed]);
  const arrow = `${useId().replace(/:/g, '')}-arrow`;

  // The order in which the arrow keys go through the drawing: as data flows.
  const keys = [
    ...edges.filter((e) => !e.out).map((e) => `port ${e.id}`),
    ...boxes.map((b) => `block ${b.id}`),
    ...edges.filter((e) => e.out).map((e) => `port ${e.id}`),
    ...lines.map((l) => `line ${l.id}`),
  ];
  // By ID, so that the keyboard stays at its block when the order changes. Damaged data can have an ID twice.
  const seen = new Set<string>();
  const boxKeys = boxes.map((b, i) => { const key = seen.has(b.id) ? `${b.id} ${i}` : b.id; seen.add(b.id); return key; });
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);
  // The selected block with those that a line joins to it, for a drawing that is too large to be fitted whole.
  const around = useMemo(() => {
    const of = new Set([item]);
    for (const l of lines) {
      const ends = [blockOfPort(l.from), blockOfPort(l.id)];
      if (ends.includes(item)) for (const end of ends) of.add(end);
    }
    const near = boxes.filter((b) => of.has(b.id));
    if (!near.some((b) => b.id === item)) return undefined;
    const [x, y] = [Math.min(...near.map((b) => b.x)), Math.min(...near.map((b) => b.y))];
    return { x, y, w: Math.max(...near.map((b) => b.x + b.width)) - x, h: Math.max(...near.map((b) => b.y + b.height)) - y };
  }, [item, boxes, lines]);

  return (
    <Canvas
      {...editor} around={around} bounds={bounds} label={label} hint={editor.movedWith || editor.onJoin ? HINT + EDIT_HINT : HINT} keys={keys} chosen={chosen}
      className={numbers ? 'bk-drawing' : 'bk-drawing nonumbers'} opens={(id) => opened.has(id)} onOpen={onOpen}
      onSelect={onSelect}
      note={unnamed > 0 ? `${unnamed === 1 ? 'One signal name has' : `${unnamed} signal names have`} no free place. Select the line to read it, or press List.` : undefined}
      bar={<>
        <label className="bk-check"><input type="checkbox" checked={types} onChange={(e) => onShow({ types: e.target.checked })} /> Data types</label>
        <label className="bk-check"><input type="checkbox" checked={numbers} onChange={(e) => onShow({ numbers: e.target.checked })} /> Order numbers</label>
        <Key />
      </>}
    >
      {({ tab, focused }) => (
        <g onClick={(e) => {
          const finding = (e.target as Element).closest<SVGGElement>('[data-finding]')?.dataset.finding;
          if (finding !== undefined) { e.stopPropagation(); onFinding(finding); }
        }}>
          <ArrowHeads id={arrow} />
          {lines.map((l) => <Line key={l.id} line={l} arrow={arrow} marks={lineFindings.get(l.id)} selected={l.id === item} tab={tab === `line ${l.id}`} />)}
          {lines.map((l) => { const { name } = placed.get(l.id)!; return name?.shown && <LineSignal key={l.id} id={l.id} name={name} selected={l.id === item} />; })}
          {drawing.dots.map((p, i) => <circle key={i} className="bk-head" cx={p.x} cy={p.y} r={3} />)}
          {boxes.map((b, i) => (
            <Box key={boxKeys[i]} box={b} selected={b.id === item || marked.has(b.id)} tab={tab === `block ${b.id}`} port={b.ports.some((x) => x.id === item) ? item : undefined} marks={findings.get(b.id)} files={filesSign(project, blockFiles, b.id)} />
          ))}
          {edges.map((e) => <EdgePort key={e.id} port={e} label={e.label} selected={e.id === item} tab={tab === `port ${e.id}`} />)}
          {lines.flatMap((l) => placed.get(l.id)!.boxes.map((box) => <LineBox key={`${l.id} ${box.text}`} id={l.id} box={box} finding={lineFindings.get(l.id)?.[0].id} />))}
          {lines.map((l) => { const { name } = placed.get(l.id)!; return name && (l.id === item || focused === `line ${l.id}`) && <LineName key={l.id} id={l.id} name={name} />; })}
        </g>
      )}
    </Canvas>
  );
}
