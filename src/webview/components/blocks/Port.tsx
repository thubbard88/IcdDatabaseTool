import { memo } from 'react';
import { PORT_HEIGHT, PORT_WIDTH } from '../../../core/blocks/arrange/sizes';
import type { DrawnPort } from './drawing';

/** A port on the edge of a box. A click selects it, and with it the line that it keeps, which has the same ID. By keyboard it is reached from the values of the block. */
export function BlockPortMark({ port, selected }: { port: DrawnPort; selected: boolean }) {
  const { x, y, out } = port;
  return (
    <g className={`bk-port${selected ? ' selected' : ''}`} data-item={port.id} data-for={`line ${port.id}`} data-join={out ? 'from' : 'to'}>
      <title>{`${port.name}, ${out ? 'out' : 'in'} port`}</title>
      <rect className="bk-mark" x={out ? x - 7 : x} y={y - 3.5} width={7} height={7} />
      <text x={out ? x - 11 : x + 11} y={y + 4} textAnchor={out ? 'end' : 'start'}>{port.short}</text>
    </g>
  );
}

/** A port of the open parent, at the left or the right edge. `x`, `y` is where its line starts or ends. */
export const EdgePort = memo(function EdgePort({ port, label, selected, tab }: { port: DrawnPort; label: string; selected: boolean; tab: boolean }) {
  const [x, y, h] = [port.out ? port.x : port.x - PORT_WIDTH, port.y - PORT_HEIGHT / 2, PORT_HEIGHT / 2];
  return (
    <g className={`bk-item bk-edge${selected ? ' selected' : ''}`} data-item={port.id} data-join={port.out ? 'to' : 'from'} data-key={`port ${port.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
      <title>{label}</title>
      <path className="bk-frame" d={`M${x} ${y} h${PORT_WIDTH - h} l${h} ${h} l${-h} ${h} h${h - PORT_WIDTH} z`} />
      <rect className="bk-ring" x={x - 4} y={y - 4} width={PORT_WIDTH + 8} height={PORT_HEIGHT + 8} />
      <text x={port.out ? x + PORT_WIDTH + 6 : x - 6} y={port.y + 4} textAnchor={port.out ? 'start' : 'end'}>{port.short}</text>
    </g>
  );
});
