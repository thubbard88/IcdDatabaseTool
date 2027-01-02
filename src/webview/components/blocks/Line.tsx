import { memo } from 'react';
import type { DrawnLine } from './drawing';

const path = (points: DrawnLine['points']) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

/** One line, in one form for all: the styles by type come with issue 440. `arrow` is the ID of the arrowhead. */
export const Line = memo(function Line({ line, selected, tab, arrow }: { line: DrawnLine; selected: boolean; tab: boolean; arrow: string }) {
  const d = path(line.points);
  // The middle of the longest piece, for the sign of a line without a free way.
  const pieces = line.points.slice(1).map((b, i) => [line.points[i], b] as const);
  const [a, b] = pieces.reduce((best, x) => (Math.hypot(x[1].x - x[0].x, x[1].y - x[0].y) > Math.hypot(best[1].x - best[0].x, best[1].y - best[0].y) ? x : best), pieces[0]);
  return (
    <g className={`bd-item bd-line${selected ? ' selected' : ''}`} data-item={line.id} data-key={`line ${line.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={line.label} aria-current={selected || undefined}>
      <title>{line.label}</title>
      <path className="bd-ring" d={d} />
      <path className="bd-hit" d={d} />
      <path className="bd-stroke" d={d} markerEnd={`url(#${arrow})`} />
      {!line.clean && <text className="bd-unclean" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 + 5} textAnchor="middle">⚠</text>}
    </g>
  );
});
