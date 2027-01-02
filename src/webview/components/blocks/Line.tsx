import { memo } from 'react';
import type { LineKind } from '../../../core/blocks/types';
import type { DrawnLine } from './drawing';
import { withFindings, type Mark } from './findings';
import type { Placed } from './labels';

type Points = DrawnLine['points'];
const path = (points: DrawnLine['points']) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

/** How far before its end a wide line stops. Up to the end, its sides would stand out beside the tip of the arrowhead. */
const STOPS: Partial<Record<LineKind, number>> = { struct: 6, array: 4 };

function stopBefore(points: Points, back: number): Points {
  const [a, b] = points.slice(-2);
  const length = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  if (!length) return points;
  const part = Math.min(1, back / length);
  return [...points.slice(0, -1), { x: b.x + (a.x - b.x) * part, y: b.y + (a.y - b.y) * part }];
}

/**
 * The form of a line by its kind, also for the key. A struct line is that of a nonvirtual bus in Simulink: two thin lines, one
 * width of ground, dashes in the centre, and a larger arrowhead. It is a wide line, the ground inside it, and dashes on that:
 * so the centre stays in the centre around each corner. `arrow` is the ID of the arrowhead, see ArrowHeads.
 */
export function LineStroke({ points, kind, arrow }: { points: Points; kind: LineKind; arrow?: string }) {
  const d = path(arrow ? stopBefore(points, STOPS[kind] ?? 0) : points);
  return (
    <g className={`bk-form kind-${kind}`}>
      <path className="bk-stroke" d={d} />
      {kind === 'struct' && <><path className="bk-gap" d={d} /><path className="bk-core" d={d} /></>}
      {/* The arrowhead on a path of its own, so that nothing of the line is drawn over it. */}
      {arrow && <path className="bk-tip" d={path(points)} markerEnd={`url(#${arrow}${kind === 'struct' ? '-struct' : ''})`} />}
    </g>
  );
}

/** The arrowheads that lines name by `id`. */
export function ArrowHeads({ id }: { id: string }) {
  return (
    <defs>
      <marker id={id} orient="auto" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="10" refX="9" refY="5"><path className="bk-head" d="M0 0 L9 5 L0 10 Z" /></marker>
      <marker id={`${id}-struct`} orient="auto" markerUnits="userSpaceOnUse" markerWidth="12" markerHeight="13" refX="12" refY="6.5"><path className="bk-head" d="M0 0 L12 6.5 L0 13 Z" /></marker>
    </defs>
  );
}

/** One line. `marks` are the findings about it. */
export const Line = memo(function Line({ line, selected, tab, arrow, marks }: { line: DrawnLine; selected: boolean; tab: boolean; arrow: string; marks?: readonly Mark[] }) {
  const label = withFindings(line.label, marks, line.facts.wrong?.text);
  const d = path(line.points);
  // The middle of the longest piece, for the sign of a line without a free way.
  const pieces = line.points.slice(1).map((b, i) => [line.points[i], b] as const);
  const [a, b] = pieces.reduce((best, x) => (Math.hypot(x[1].x - x[0].x, x[1].y - x[0].y) > Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y) ? x : best), pieces[0]);
  return (
    <g className={`bk-item bk-line${selected ? ' selected' : ''}`} data-item={line.id} data-key={`line ${line.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
      <title>{label}</title>
      <path className="bk-ring" d={d} />
      <path className="bk-hit" d={d} />
      <LineStroke points={line.points} kind={line.facts.kind} arrow={arrow} />
      {!line.clean && <text className="bk-unclean" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 + 5} textAnchor="middle">⚠</text>}
    </g>
  );
});

/** The name of a line, over all lines, so that none is drawn through it. A click selects the line. */
export function LineSignal({ id, name, selected }: { id: string; name: NonNullable<Placed['name']>; selected: boolean }) {
  return (
    <g className={`bk-name-at${selected ? ' selected' : ''}`} data-item={id} data-for={`line ${id}`} aria-hidden="true">
      <rect x={name.x - 2} y={name.y + 1} width={name.width + 4} height={12} />
      <text className="bk-signal" x={name.x} y={name.y + 11}>{name.text}</text>
    </g>
  );
}

/** The small boxes of a line, on it. A click selects the line. On the words of a finding it opens the finding. */
export const LineBox = memo(function LineBox({ id, box, finding }: { id: string; box: Placed['boxes'][number]; finding?: string }) {
  return (
    <g className={`bk-sign${box.warn ? ' warn' : ''}`} data-item={id} data-for={`line ${id}`} data-finding={finding} aria-hidden="true">
      <rect x={box.x} y={box.y} width={box.width} height={14} />
      <text x={box.x + box.width / 2} y={box.y + 10.5} textAnchor="middle">{box.text}</text>
    </g>
  );
});

/** The name of the line that is selected or has the keyboard, above everything, also where it had no free place. */
export function LineName({ id, name }: { id: string; name: NonNullable<Placed['name']> }) {
  return (
    <g className="bk-said" data-item={id} data-for={`line ${id}`} aria-hidden="true">
      <rect x={name.x - 3} y={name.y} width={name.width + 6} height={14} />
      <text x={name.x} y={name.y + 11}>{name.text}</text>
    </g>
  );
}
