import { memo } from 'react';
import type { LineKind } from '../../../core/blocks/types';
import type { DrawnLine } from './drawing';
import type { Placed } from './labels';

const path = (points: DrawnLine['points']) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

/**
 * The form of a line by its kind, also for the key. Two thin lines with a dashed centre are a wide line, the ground inside
 * it, and dashes on that: so the centre stays in the centre around each corner. `arrow` is the ID of the arrowhead.
 */
export function LineStroke({ d, kind, arrow }: { d: string; kind: LineKind; arrow?: string }) {
  return (
    <g className={`bd-form kind-${kind}`}>
      <path className="bd-stroke" d={d} />
      {kind === 'struct' && <><path className="bd-gap" d={d} /><path className="bd-core" d={d} /></>}
      {/* The arrowhead on a path of its own, so that nothing of the line is drawn over it. */}
      {arrow && <path className="bd-tip" d={d} markerEnd={`url(#${arrow})`} />}
    </g>
  );
}

/** One line with its name. `name` is where that stands, if it has a free place. */
export const Line = memo(function Line({ line, selected, tab, arrow, name }: { line: DrawnLine; selected: boolean; tab: boolean; arrow: string; name?: Placed['name'] }) {
  const d = path(line.points);
  // The middle of the longest piece, for the sign of a line without a free way.
  const pieces = line.points.slice(1).map((b, i) => [line.points[i], b] as const);
  const [a, b] = pieces.reduce((best, x) => (Math.hypot(x[1].x - x[0].x, x[1].y - x[0].y) > Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y) ? x : best), pieces[0]);
  return (
    <g className={`bd-item bd-line${selected ? ' selected' : ''}`} data-item={line.id} data-key={`line ${line.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={line.label} aria-current={selected || undefined}>
      <title>{line.label}</title>
      <path className="bd-ring" d={d} />
      <path className="bd-hit" d={d} />
      <LineStroke d={d} kind={line.facts.kind} arrow={arrow} />
      {name?.shown && <text className="bd-signal" x={name.x} y={name.y + 11}>{name.text}</text>}
      {!line.clean && <text className="bd-unclean" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 + 5} textAnchor="middle">⚠</text>}
    </g>
  );
});

/** The small boxes of a line, on it. A click selects the line. On the words of a finding it opens the finding. */
export const LineBox = memo(function LineBox({ id, box, finding }: { id: string; box: Placed['boxes'][number]; finding?: string }) {
  return (
    <g className={`bd-sign${box.warn ? ' warn' : ''}`} data-item={id} data-finding={finding} aria-hidden="true">
      <rect x={box.x} y={box.y} width={box.width} height={14} />
      <text x={box.x + box.width / 2} y={box.y + 10.5} textAnchor="middle">{box.text}</text>
    </g>
  );
});

/** The name of the line that is selected or has the keyboard, above everything, also where it had no free place. */
export function LineName({ id, name }: { id: string; name: NonNullable<Placed['name']> }) {
  return (
    <g className="bd-said" data-item={id} aria-hidden="true">
      <rect x={name.x - 3} y={name.y} width={name.width + 6} height={14} />
      <text x={name.x} y={name.y + 11}>{name.text}</text>
    </g>
  );
}
