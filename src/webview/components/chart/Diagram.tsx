import { useId, type ReactNode } from 'react';
import { Canvas, type Editor } from '../canvas/Canvas';
import { alwaysTrue, type ChartDrawing, type DrawnState, type DrawnTransition, type Sort } from './layout';
import '../blocks/diagram.css';
import './chart.css';

/** The drawing of a chart on the canvas. */

const HINT = 'Arrow keys go through states and transitions. Space selects. Enter on a transition goes to its condition. Shift with an arrow key moves the view; plus, minus and 0 zoom.';
const EDIT_HINT = ' M moves a state, J draws a transition from it, Delete removes, the menu key or Shift with F10 opens the menu. Drag a state to move it, and drag from its edge to the edge of another to draw a transition.';

export const SORT: Record<Sort, string> = {
  leaves: 'leaves its source', self: 'leaves its state and enters it again', inner: 'inner: it does not leave its source', 'to outer': 'to an outer state, which it does not leave',
};

export type Mark = { level: string };

interface Props {
  drawing: ChartDrawing;
  label: string;
  item?: string;
  editor: Editor;
  /** The active states of a run, lit. */
  lit: ReadonlySet<string>;
  findings: ReadonlyMap<string, Mark>;
  onSelect: (id: string | undefined) => void;
  /** Enter or a double click on a transition. */
  onOpen: (id: string) => void;
  /** Drawn over all, as the marks of a comparison. */
  over?: ReactNode;
  /** More controls beside zoom. */
  bar?: ReactNode;
  /** What is said after the name of a state or a transition, by its ID. */
  said?: (id: string) => string | undefined;
}
const withWord = (label: string, word: string | undefined) => (word ? `${label}. ${word}` : label);

const stateName = (d: ChartDrawing, id: string) => d.states.find((s) => s.id === id)?.state.name ?? 'a state that is gone';

export function stateLabel(d: ChartDrawing, s: DrawnState, lit: boolean, finding?: Mark): string {
  return [
    `State ${s.state.name}`,
    s.inside === undefined ? 'at the top level' : `inside ${stateName(d, s.inside)}`,
    d.dots.some((x) => x.to.x === s.x && x.container === s.inside && x.to.y > s.y && x.to.y < s.y + s.h) ? 'the default transition leads here' : '',
    ...s.rows,
    lit ? 'active' : '',
    finding ? `! ${finding.level}` : '',
  ].filter(Boolean).join(', ');
}

export function transitionLabel(d: ChartDrawing, x: DrawnTransition, finding?: Mark): string {
  return [
    `Transition from ${stateName(d, x.t.from)} to ${stateName(d, x.t.to)}`,
    alwaysTrue(x.t) ? 'always true' : `condition ${x.t.condition}`,
    x.order === undefined ? '' : `order ${x.order}`,
    x.sort === 'leaves' ? '' : SORT[x.sort],
    finding ? `! ${finding.level}` : '',
  ].filter(Boolean).join(', ');
}

export function ChartDiagram({ drawing, label, item, editor, lit, findings, onSelect, onOpen, over, bar, said }: Props) {
  const id = useId().replace(/:/g, '');
  const ordered = [...drawing.states];
  const keys = ordered.flatMap((s) => [`state ${s.id}`, ...drawing.transitions.filter((x) => x.t.from === s.id).sort((a, b) => a.t.order - b.t.order).map((x) => `transition ${x.id}`)]);
  const chosen = keys.find((k) => k.slice(k.indexOf(' ') + 1) === item);
  const isLine = new Set(drawing.transitions.map((x) => x.id));
  return (
    <Canvas
      {...editor} bounds={drawing.bounds} label={label} hint={editor.movedWith || editor.onJoin ? HINT + EDIT_HINT : HINT} keys={keys} chosen={chosen}
      bar={bar} className="ct" opens={(x) => isLine.has(x)} onOpen={onOpen} onSelect={(x) => onSelect(x)}
    >
      {({ tab }) => (
        <g>
          <defs>
            <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
              <path className="bk-head" d="M0 0L10 5L0 10z" />
            </marker>
          </defs>
          {ordered.map((s) => {
            const on = lit.has(s.id);
            const mark = findings.get(s.id);
            return (
              <g
                key={s.id} className={['bk-item', 'ct-state', s.id === item && 'selected', on && 'lit'].filter(Boolean).join(' ')}
                data-item={s.id} data-key={`state ${s.id}`} data-move={editor.movedWith ? s.id : undefined} role="button" aria-pressed={s.id === item}
                aria-label={withWord(stateLabel(drawing, s, on, mark), said?.(s.id))} tabIndex={tab === `state ${s.id}` ? 0 : -1}
              >
                <rect className="bk-ring" x={s.x - 5} y={s.y - 5} width={s.w + 10} height={s.h + 10} rx={16} />
                <rect className="bk-frame" x={s.x} y={s.y} width={s.w} height={s.h} rx={12} />
                {on && <rect className="ct-lit" x={s.x + 4} y={s.y + 4} width={s.w - 8} height={s.h - 8} rx={9} />}
                <text className="bk-name" x={s.x + 12} y={s.y + 17}>{s.name}</text>
                {s.rows.map((row, i) => <text key={i} className="ct-row" x={s.x + 12} y={s.y + 34 + i * 16}>{row}</text>)}
                {(s.rows.length > 0 || s.outer) && <line className="bk-inner" x1={s.x} x2={s.x + s.w} y1={s.y + 24} y2={s.y + 24} />}
                {on && <text className="ct-word" x={s.x + s.w - 8} y={s.y + s.h - 7} textAnchor="end">active</text>}
                {mark && <text className={`bk-finding ${mark.level === 'Error' ? 'error' : ''}`} x={s.x + s.w - 8} y={s.y + 17} textAnchor="end">! {mark.level}</text>}
                {/* The edge: a transition is dragged from it, and to it. */}
                {editor.onJoin && <rect className="ct-edge" data-join="from" data-item={s.id} x={s.x} y={s.y} width={s.w} height={s.h} rx={12} />}
              </g>
            );
          })}
          {drawing.dots.map((d) => (
            <g key={d.container ?? ''} className="ct-dot" aria-hidden="true">
              <circle cx={d.at.x} cy={d.at.y} r={5} />
              <path d={`M ${d.at.x} ${d.at.y} Q ${d.at.x} ${d.to.y} ${d.to.x} ${d.to.y}`} markerEnd={`url(#${id}-arrow)`} />
            </g>
          ))}
          {drawing.transitions.map((x) => {
            const mark = findings.get(x.id);
            const w = x.text.length * 6.3 + 10;
            return (
              <g
                key={x.id} className={`bk-item bk-line ct-line ct-${x.sort.replace(' ', '-')}${x.id === item ? ' selected' : ''}`}
                data-item={x.id} data-key={`transition ${x.id}`} role="button" aria-pressed={x.id === item}
                aria-label={withWord(transitionLabel(drawing, x, mark), said?.(x.id))} tabIndex={tab === `transition ${x.id}` ? 0 : -1}
              >
                <path className="bk-ring" d={x.d} />
                <path className="bk-hit" d={x.d} />
                <path className="ct-stroke" d={x.d} markerEnd={`url(#${id}-arrow)`} />
                {x.sort === 'inner' && <rect className="ct-inner" x={x.from.x - 4} y={x.from.y - 4} width={8} height={8} />}
                <g className={`bk-name-at${alwaysTrue(x.t) ? ' ct-always' : ''}`}>
                  <rect x={x.labelAt.x - w / 2} y={x.labelAt.y - 9} width={w} height={18} rx={3} />
                  <text className="bk-signal" x={x.labelAt.x} y={x.labelAt.y + 4} textAnchor="middle">{x.text}</text>
                </g>
                {mark && <text className={`bk-finding ${mark.level === 'Error' ? 'error' : ''}`} x={x.labelAt.x} y={x.labelAt.y + 22} textAnchor="middle">! {mark.level}</text>}
              </g>
            );
          })}
          {/* Over all lines, so that no words hide a number. The line says its order itself. */}
          {drawing.transitions.map((x) => x.order !== undefined && (
            <g key={x.id} className="ct-order" data-item={x.id} data-for={`transition ${x.id}`} aria-hidden="true">
              <circle cx={x.orderAt.x} cy={x.orderAt.y} r={8} />
              <text x={x.orderAt.x} y={x.orderAt.y + 4} textAnchor="middle">{x.order}</text>
            </g>
          ))}
          {over}
        </g>
      )}
    </Canvas>
  );
}
