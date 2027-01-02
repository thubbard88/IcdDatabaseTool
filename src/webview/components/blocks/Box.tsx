import { memo } from 'react';
import type { BlockKind } from '../../../core/model/types';
import type { DrawnBox } from './drawing';
import { BlockPortMark } from './Port';
import { KIND } from './words';

/** The outline says the kind too: square for code, round corners for a chart, cut corners for logic, two frames for a parent. */
function Frame({ kind, width: w, height: h }: { kind: BlockKind; width: number; height: number }) {
  if (kind === 'logic') return <path className="bd-frame" d={`M12 0 H${w - 12} L${w} 12 V${h - 12} L${w - 12} ${h} H12 L0 ${h - 12} V12 Z`} />;
  return (
    <>
      <rect className="bd-frame" width={w} height={h} rx={kind === 'chart' ? 16 : 0} />
      {kind === 'parent' && <rect className="bd-inner" x={3} y={3} width={w - 6} height={h - 6} />}
    </>
  );
}

/** One block. `finding` is the worst level of the findings about it. */
export const Box = memo(function Box({ box, selected, tab, port, finding }: { box: DrawnBox; selected: boolean; tab: boolean; /** The selected port of this block. */ port?: string; finding?: string }) {
  const { width, height, ports } = box;
  // The words stand between the port names.
  const side = (out: boolean) => Math.max(0, ...ports.filter((x) => x.out === out).map((x) => x.short.length));
  const middle = width / 2 + (side(false) - side(true)) * 3;
  // One line under the rate: a finding before the warning of the order.
  const warn = finding ? `! ${finding}` : box.against ? '! order against data' : undefined;
  const label = finding ? `${box.label}. ${finding}: a finding of the checks` : box.label;
  return (
    <g transform={`translate(${box.x} ${box.y})`} className={`bd-item bd-box ${box.block.kind}${selected ? ' selected' : ''}`} data-item={box.id} data-move={box.id} data-key={`block ${box.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
      <title>{label}</title>
      <Frame kind={box.block.kind} width={width} height={height} />
      <rect className="bd-ring" x={-5} y={-5} width={width + 10} height={height + 10} />
      {box.number && <text className="bd-number" x={width - 7} y={14} textAnchor="end">{box.against ? '⚠ ' : ''}{box.number}</text>}
      <g textAnchor="middle" transform={`translate(${middle} ${height / 2})`}>
        <text className="bd-name" y={-12}>{box.name}</text>
        <text className="bd-small" y={4}>{KIND[box.block.kind]}</text>
        <text className="bd-small" y={19}>{box.rate}</text>
        {warn && <text className={`bd-finding ${finding?.toLowerCase() ?? ''}`} y={34}>{warn}</text>}
      </g>
      {/* Only seen from far: see Diagram. */}
      <text className="bd-far" x={width / 2} y={height / 2} textAnchor="middle" dominantBaseline="central" aria-hidden="true">{box.number ?? box.name.slice(0, 3)}</text>
      {ports.map((p, i) => <BlockPortMark key={i} port={p} selected={p.id === port} />)}
    </g>
  );
});
