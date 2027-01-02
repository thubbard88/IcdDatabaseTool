import { useId, useMemo, type ReactNode } from 'react';
import { PORT_HEIGHT, PORT_WIDTH } from '../../../../core/blocks/arrange/sizes';
import { Canvas } from '../../canvas/Canvas';
import { Box } from '../Box';
import type { Drawing, DrawnLine } from '../drawing';
import { placeLabels } from '../labels';
import { ArrowHeads, Line, LineBox, LineSignal } from '../Line';
import { EdgePort } from '../Port';
import '../diagram.css';
import './compare.css';
import type { Change, Mark, Picture } from './versions';

/**
 * One version of a parent on the canvas (issue 463). Blocks and lines are drawn as on the screen Blocks. What is the same
 * is pale. What differs has a word and a form of its own: a new block a double frame, a removed one a crossed frame, a
 * changed one a thick frame. So they are told apart without colour.
 */

const NONE = new Map<string, Mark>();
const NO_FINDINGS = new Map();
const HINT = 'Arrow keys go from block to block. Shift with an arrow key moves the view; plus, minus and 0 zoom. The list beside the diagram says all of it.';

/** What a mark says, on the diagram and to a screen reader. */
export const saidOf = (mark: Mark | undefined, choose?: boolean) => [mark?.word, choose ? 'choose' : undefined].filter(Boolean).join(', ');

/** The frame of the word at a mark says the same as that of the block. */
export function Badge({ x, y, mark, choose }: { x: number; y: number; mark?: Mark; /** A question waits here. */ choose?: boolean }) {
  const words = saidOf(mark, choose);
  if (!words) return null;
  const change: Change = mark?.change ?? 'changed';
  const width = words.length * 6.6 + (change === 'removed' ? 28 : 14);
  return (
    <g className={`cm-badge cm-${change}`} transform={`translate(${x} ${y})`} aria-hidden="true">
      <rect className="cm-plate" width={width} height={15} />
      {change === 'new' && <rect className="cm-plate" x={3} y={3} width={width - 6} height={9} />}
      {change === 'removed' && <path className="cm-cross" d={`M0 0 L6 6 M0 6 L6 0 M${width - 6} 9 L${width} 15 M${width - 6} 15 L${width} 9`} />}
      <text x={width / 2} y={11.5} textAnchor="middle">{words}</text>
    </g>
  );
}

export function Frame({ mark, w, h }: { mark: Mark; w: number; h: number }) {
  if (mark.change === 'new') return <rect className="cm-double" x={-6} y={-6} width={w + 12} height={h + 12} />;
  if (mark.change === 'removed') return <path className="cm-cross" d={`M0 0 L${w} ${h} M0 ${h} L${w} 0 M-6 -6 H${w + 6} V${h + 6} H-6 Z`} />;
  // Changed only inside is thick and broken, so that it is seen as less than a change of the block itself.
  return <rect className={mark.word === 'changed inside' ? 'cm-thick cm-inside' : 'cm-thick'} x={-6} y={-6} width={w + 12} height={h + 12} />;
}

/** The middle of the longest piece of a line. */
export function middle(points: DrawnLine['points']) {
  let best = [points[0], points[0]];
  let long = -1;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    if (length > long) [long, best] = [length, [a, b]];
  }
  return { x: (best[0].x + best[1].x) / 2, y: (best[0].y + best[1].y) / 2 };
}

export function ComparePicture({ drawing, bounds, marks = NONE, all, choose, item, label, onSelect, extra }: {
  drawing: Drawing;
  bounds: Picture['bounds'];
  /** What is marked in this version: by block, by port of the parent, and "line " and the line. */
  marks?: ReadonlyMap<string, Mark>;
  /** What is marked in any version, which is not pale in the one that the others are compared with. */
  all?: ReadonlySet<string>;
  /** Where a question waits. */
  choose?: ReadonlySet<string>;
  item?: string;
  label: string;
  onSelect: (id: string | undefined) => void;
  extra?: ReactNode;
}) {
  const { boxes, edges, lines } = drawing;
  const placed = useMemo(() => placeLabels(drawing, false, NO_FINDINGS), [drawing]);
  const arrow = `${useId().replace(/:/g, '')}-arrow`;
  const keys = useMemo(() => [
    ...edges.filter((e) => !e.out).map((e) => `port ${e.id}`),
    ...boxes.map((b) => `block ${b.id}`),
    ...edges.filter((e) => e.out).map((e) => `port ${e.id}`),
    ...lines.map((l) => `line ${l.id}`),
  ], [boxes, edges, lines]);
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);
  const tone = (key: string) => {
    const mark = marks.get(key);
    return mark ? `cm-is-${mark.change}` : all?.has(key) || choose?.has(key) ? '' : 'cm-same';
  };
  const said = (label: string, key: string) => { const word = saidOf(marks.get(key), choose?.has(key)); return word ? `${label}. ${word}` : label; };
  return (
    <>
      <Canvas
        bounds={bounds} label={label} hint={HINT} keys={keys} chosen={chosen} className="bk-drawing cm-drawing" bar={extra}
        onSelect={(id) => onSelect(id)}
      >
        {({ tab }) => (
          <>
            <ArrowHeads id={arrow} />
            {lines.map((l) => { const mark = marks.get(`line ${l.id}`); return (
              <g key={l.id} className={tone(`line ${l.id}`)}>
                {mark && <path className={`cm-under cm-${mark.change}`} d={l.points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ')} />}
                <Line line={mark || choose?.has(`line ${l.id}`) ? { ...l, label: said(l.label, `line ${l.id}`) } : l} arrow={arrow} selected={l.id === item} tab={tab === `line ${l.id}`} />
              </g>
            ); })}
            {lines.map((l) => { const { name } = placed.get(l.id)!; return name?.shown && <g key={l.id} className={tone(`line ${l.id}`)}><LineSignal id={l.id} name={name} selected={l.id === item} /></g>; })}
            {drawing.dots.map((p, i) => <circle key={i} className="bk-head" cx={p.x} cy={p.y} r={3} />)}
            {boxes.map((b) => { const mark = marks.get(b.id); return (
              <g key={b.id} className={tone(b.id)}>
                <Box box={mark || choose?.has(b.id) ? { ...b, label: said(b.label, b.id) } : b} selected={b.id === item} tab={tab === `block ${b.id}`} />
                {mark && <g transform={`translate(${b.x} ${b.y})`} className={`cm-${mark.change}`} aria-hidden="true"><Frame mark={mark} w={b.width} h={b.height} /></g>}
              </g>
            ); })}
            {edges.map((e) => <g key={e.id} className={tone(e.id)}><EdgePort port={e} label={said(e.label, e.id)} selected={e.id === item} tab={tab === `port ${e.id}`} /></g>)}
            {lines.flatMap((l) => placed.get(l.id)!.boxes.map((box) => <g key={`${l.id} ${box.text}`} className={tone(`line ${l.id}`)}><LineBox id={l.id} box={box} /></g>))}
            {/* Over all, so that nothing hides a word. */}
            {lines.map((l) => {
              if (!marks.has(`line ${l.id}`) && !choose?.has(`line ${l.id}`)) return null;
              const at = middle(l.points);
              // Above the small boxes of the line and the words of a block, where they are in the way.
              const marked = boxes.filter((b) => marks.has(b.id) || choose?.has(b.id)).map((b) => ({ x: b.x, y: b.y - 20, width: saidOf(marks.get(b.id), choose?.has(b.id)).length * 6.6 + 28 }));
              const over = [...[...placed.values()].flatMap((p) => p.boxes), ...marked].filter((b) => b.x < at.x + 60 && at.x - 60 < b.x + b.width && b.y < at.y + 10 && at.y - 10 < b.y + 14);
              return <Badge key={l.id} x={at.x - 20} y={over.length ? Math.min(...over.map((b) => b.y)) - 17 : at.y - 7} mark={marks.get(`line ${l.id}`)} choose={choose?.has(`line ${l.id}`)} />;
            })}
            {boxes.map((b) => <Badge key={b.id} x={b.x} y={b.y - 20} mark={marks.get(b.id)} choose={choose?.has(b.id)} />)}
            {edges.map((e) => <Badge key={e.id} x={e.out ? e.x : e.x - PORT_WIDTH} y={e.y - PORT_HEIGHT - 11} mark={marks.get(e.id)} choose={choose?.has(e.id)} />)}
          </>
        )}
      </Canvas>
      {!keys.length && <p className="muted">There is nothing to draw in this version: <span>{label}</span>.</p>}
    </>
  );
}
