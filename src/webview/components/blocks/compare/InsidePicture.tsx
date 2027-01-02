import { useMemo, type ReactNode } from 'react';
import { ChartDiagram } from '../../chart/Diagram';
import type { ChartDrawing } from '../../chart/layout';
import { LogicCanvas } from '../../logic/Diagram';
import type { LogicDrawing } from '../../logic/drawing';
import { Badge, Frame, middle, saidOf } from './Picture';
import type { Mark } from './versions';
import './compare.css';

/** The inside of a chart or a logic block in one version, drawn by the drawing of its editor, with the marks over it (issue 463). */

const NONE = new Map<string, never>();
const NOTHING = new Set<string>();
const READ = {};

interface Shared {
  marks: ReadonlyMap<string, Mark>;
  all: ReadonlySet<string>;
  choose?: ReadonlySet<string>;
  item?: string;
  label: string;
  onSelect: (id: string | undefined) => void;
  extra?: ReactNode;
}

/** What is the same is pale. By the ID that each thing has in the drawing. */
function Pale({ ids, all, choose }: { ids: string[]; all: ReadonlySet<string>; choose?: ReadonlySet<string> }) {
  const same = ids.filter((id) => ![id, `line ${id}`].some((key) => all.has(key) || choose?.has(key)));
  if (!same.length) return null;
  return <style>{same.map((id) => `.cm-inner .bk-item[data-item=${JSON.stringify(id)}]`).join(',') + '{opacity:.55}'}</style>;
}

/** The words of the marks, as a screen reader has them. */
const wordsFor = (marks: ReadonlyMap<string, Mark>, choose?: ReadonlySet<string>) => (key: string) => saidOf(marks.get(key), choose?.has(key)) || undefined;

interface At { key: string; x: number; y: number; w?: number; h?: number; badge: { x: number; y: number } }

function Marked({ at, marks, choose }: { at: At[]; marks: ReadonlyMap<string, Mark>; choose?: ReadonlySet<string> }) {
  return (
    <g aria-hidden="true">
      {at.map(({ key, x, y, w, h }) => { const mark = marks.get(key); return mark && w !== undefined && (
        <g key={key} transform={`translate(${x} ${y})`} className={`cm-${mark.change}`}><Frame mark={mark} w={w} h={h!} /></g>
      ); })}
      {at.map(({ key, badge }) => <Badge key={key} x={badge.x} y={badge.y} mark={marks.get(key)} choose={choose?.has(key)} />)}
    </g>
  );
}

export function ChartPictureView({ drawing, marks, all, choose, item, label, onSelect, extra }: Shared & { drawing: ChartDrawing }) {
  const at: At[] = [
    ...drawing.states.map((s) => ({ key: s.id, x: s.x, y: s.y, w: s.w, h: s.h, badge: { x: s.x, y: s.y - 20 } })),
    ...drawing.transitions.map((t) => ({ key: t.id, x: t.labelAt.x, y: t.labelAt.y, badge: { x: t.labelAt.x - 24, y: t.labelAt.y + 11 } })),
  ];
  return (
    <div className="cm-inner">
      <Pale ids={at.map((x) => x.key)} all={all} choose={choose} />
      <ChartDiagram drawing={drawing} label={label} item={item} editor={READ} bar={extra} lit={NOTHING} findings={NONE} onSelect={onSelect} onOpen={onSelect} said={wordsFor(marks, choose)} over={<Marked at={at} marks={marks} choose={choose} />} />
    </div>
  );
}

export function LogicPictureView({ drawing, marks, all, choose, item, label, onSelect, extra }: Shared & { drawing: LogicDrawing }) {
  const at: At[] = [
    ...drawing.elements.map((e) => ({ key: e.id, x: e.x, y: e.y, w: e.width, h: e.height, badge: { x: e.x, y: e.y - 20 } })),
    ...drawing.edges.map((e) => ({ key: e.id, x: e.x, y: e.y, badge: { x: e.out ? e.x : e.x - 40, y: e.y - 24 } })),
    ...drawing.lines.map((l) => { const m = middle(l.points); return { key: `line ${l.id}`, x: m.x, y: m.y, badge: { x: m.x - 20, y: m.y - 7 } }; }),
  ];
  const words = wordsFor(marks, choose);
  const add = <T extends { label: string }>(x: T, key: string): T => { const word = words(key); return word ? { ...x, label: `${x.label}. ${word}` } : x; };
  const named = useMemo(() => ({
    ...drawing, elements: drawing.elements.map((e) => add(e, e.id)), edges: drawing.edges.map((e) => add(e, e.id)), lines: drawing.lines.map((l) => add(l, `line ${l.id}`)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [drawing, marks, choose]);
  const ids = [...drawing.elements, ...drawing.edges, ...drawing.lines].map((x) => x.id);
  return (
    <div className="cm-inner">
      <Pale ids={ids} all={all} choose={choose} />
      <LogicCanvas drawing={named} item={item} faults={NONE} editor={READ} label={label} types={false} onShow={() => {}} onSelect={onSelect} bar={extra} over={<Marked at={at} marks={marks} choose={choose} />} />
    </div>
  );
}
