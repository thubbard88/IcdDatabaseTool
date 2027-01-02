import { Fragment, memo } from 'react';
import { useProject } from '../../model/store';
import { PORT_HEIGHT, PORT_WIDTH } from '../../../core/blocks/arrange/sizes';
import { Go } from '../../lib/router';
import { cut, edgeNames, LINE_NAME, type DrawnPort, type EdgeMark } from './drawing';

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

/**
 * What a bound port is in the ICD, beyond its name. A click on a name opens it. By keyboard it is opened from the values of
 * the port, so that the drawing keeps one Tab stop.
 */
function IcdNames({ port }: { port: EdgeMark }) {
  const { project } = useProject();
  if (!port.icd?.length) return null;
  const own = edgeNames({ ...port, icd: undefined });
  const x = port.out ? port.x + PORT_WIDTH + own + 8 : port.x - PORT_WIDTH - own - 8;
  const bus = (discrete: string) => project.discreteLinks.find((l) => l.discretes.some((d) => d.id === discrete))?.bus;
  return (
    <text className="bk-icd" x={x} y={port.y + 4} textAnchor={port.out ? 'start' : 'end'} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      {port.icd.map((y, i) => (
        <Fragment key={y.signal ?? y.discrete}>
          {i > 0 && ', '}
          <Go to={y.signal !== undefined ? 'signals' : 'buses'} param={y.signal ?? bus(y.discrete!)} tabIndex={-1}>{cut(y.name, LINE_NAME)}</Go>
        </Fragment>
      ))}
      {port.word && <tspan> {port.word}</tspan>}
    </text>
  );
}

/** A port of the open parent, at the left or the right edge. `x`, `y` is where its line starts or ends. */
export const EdgePort = memo(function EdgePort({ port, label, selected, tab }: { port: EdgeMark; label: string; selected: boolean; tab: boolean }) {
  const [x, y, h] = [port.out ? port.x : port.x - PORT_WIDTH, port.y - PORT_HEIGHT / 2, PORT_HEIGHT / 2];
  return (
    <>
      <g className={`bk-item bk-edge${selected ? ' selected' : ''}`} data-item={port.id} data-join={port.out ? 'to' : 'from'} data-key={`port ${port.id}`} role="button" tabIndex={tab ? 0 : -1} aria-label={label} aria-current={selected || undefined}>
        <title>{label}</title>
        <path className="bk-frame" d={`M${x} ${y} h${PORT_WIDTH - h} l${h} ${h} l${-h} ${h} h${h - PORT_WIDTH} z`} />
        <rect className="bk-ring" x={x - 4} y={y - 4} width={PORT_WIDTH + 8} height={PORT_HEIGHT + 8} />
        <text x={port.out ? x + PORT_WIDTH + 6 : x - 6} y={port.y + 4} textAnchor={port.out ? 'start' : 'end'}>{port.short}</text>
      </g>
      <IcdNames port={port} />
    </>
  );
});
