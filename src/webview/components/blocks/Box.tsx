import { memo } from 'react';
import type { BlockKind } from '../../../core/model/types';
import { AGAINST, type DrawnBox } from './drawing';
import { saysOrder, withFindings, type Mark } from './findings';
import { BlockPortMark } from './Port';
import { KIND } from './words';

/** The outline says the kind too: square for code, round corners for a chart, cut corners for logic, two frames for a parent. */
function Frame({ kind, width: w, height: h }: { kind: BlockKind; width: number; height: number }) {
  if (kind === 'logic') return <path className="bk-frame" d={`M12 0 H${w - 12} L${w} 12 V${h - 12} L${w - 12} ${h} H12 L0 ${h - 12} V12 Z`} />;
  return (
    <>
      <rect className="bk-frame" width={w} height={h} rx={kind === 'chart' ? 16 : 0} />
      {kind === 'parent' && <rect className="bk-inner" x={3} y={3} width={w - 6} height={h - 6} />}
    </>
  );
}

/** One block. `marks` are the findings about it, `files` the words about its files. */
export const Box = memo(function Box({ box, selected, tab, port, marks, files }: { box: DrawnBox; selected: boolean; tab: boolean; /** The selected port of this block. */ port?: string; marks?: readonly Mark[]; files?: string }) {
  const { width, height, ports } = box;
  // The words stand between the port names.
  const side = (out: boolean) => Math.max(0, ...ports.filter((x) => x.out === out).map((x) => x.short.length));
  const middle = width / 2 + (side(false) - side(true)) * 3;
  // One line under the rate. That the order is against the data has words of its own. Only another error comes before them.
  const order = saysOrder(marks, box.against);
  const other = marks?.find((m) => !order || !saysOrder([m], true));
  const first = box.against && other?.level !== 'Error' ? undefined : other;
  const warn = first ? `! ${first.level}` : box.against ? '! order against data' : undefined;
  const level = (first ?? marks?.[0])?.level.toLowerCase() ?? '';
  const label = withFindings(box.against && !order ? `${box.label}. Warning: ${AGAINST}` : box.label, marks) + (files ? `. Files: ${files}` : '');
  return (
    <g transform={`translate(${box.x} ${box.y})`} className={`bk-item bk-box ${box.block.kind}${selected ? ' selected' : ''}`} data-item={box.id} data-move={box.id} data-key={`block ${box.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
      <title>{label}</title>
      <Frame kind={box.block.kind} width={width} height={height} />
      <rect className="bk-ring" x={-5} y={-5} width={width + 10} height={height + 10} />
      {box.number && <text className="bk-number" x={width - 7} y={14} textAnchor="end">{box.against ? '⚠ ' : ''}{box.number}</text>}
      <g textAnchor="middle" transform={`translate(${middle} ${height / 2})`}>
        <text className="bk-name" y={-12}>{box.name}</text>
        <text className="bk-small" y={4}>{KIND[box.block.kind]}</text>
        <text className="bk-small" y={19}>{box.rate}</text>
        {warn && <text className={`bk-finding ${level}`} y={34}>{warn}</text>}
      </g>
      {/* Below the box, which has no room for another line. */}
      {files && <text className="bk-files" x={width / 2} y={height + 17} textAnchor="middle">{files}</text>}
      {/* Only seen from far: see Diagram. */}
      <text className="bk-far" x={width / 2} y={height / 2} textAnchor="middle" dominantBaseline="central" aria-hidden="true">{box.number ?? box.name.slice(0, 3)}</text>
      {ports.map((p, i) => <BlockPortMark key={i} port={p} selected={p.id === port} />)}
    </g>
  );
});
