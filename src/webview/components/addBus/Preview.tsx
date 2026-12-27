import { useMemo } from 'react';
import { BAR_H, CANVAS_PAD, CARD_H, CARD_W, LABEL_H, pathD, topology, type Point } from '../../../core/topology';
import { shade, tint } from '../../lib/shade';
import type { Project } from '../../../core/model/types';

/** Most empty room kept between two things that are drawn. */
const ROOM = 60;

/** Closes up empty room along one axis. The order of things stays as on Topology. */
function closeUp(spans: [from: number, to: number][]): (at: number) => number {
  const cuts: [at: number, less: number][] = [];
  let end: number | undefined;
  let less = 0;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (end !== undefined && from - end > ROOM) cuts.push([from, less += from - end - ROOM]);
    end = Math.max(end ?? to, to);
  }
  return (at) => at - (cuts.filter(([from]) => from <= at).at(-1)?.[1] ?? 0);
}

/** The bus and what is on it, arranged as on Topology but closer together. The table below it says the same in words. */
export function Preview({ project, bus }: { project: Project; bus: string }) {
  const { g, y, height, top } = useMemo(() => {
    const geometry = topology(project, { buses: new Set([bus]), onlyConnected: true });
    const spans: [number, number][] = [
      ...geometry.cards.map((c): [number, number] => [c.y, c.y + CARD_H]), ...geometry.boxes.map((b): [number, number] => [b.y, b.y + BAR_H]),
      ...geometry.labels.map((l): [number, number] => [l.y, l.y + LABEL_H]), ...geometry.lines.flatMap((l) => l.points.map(([, at]): [number, number] => [at, at])),
    ];
    const at = closeUp(spans);
    const from = at(Math.min(...spans.map((x) => x[0])));
    return { g: geometry, y: at, top: from - CANVAS_PAD, height: at(Math.max(...spans.map((x) => x[1]))) - from + 2 * CANVAS_PAD };
  }, [project, bus]);
  const xs = [...g.cards.flatMap((c) => [c.x, c.x + CARD_W]), ...g.boxes.flatMap((b) => [b.x, b.x + b.w]), ...g.labels.flatMap((l) => [l.x, l.x + l.w])];
  const x = Math.min(...xs) - CANVAS_PAD;
  const w = Math.max(...xs) + CANVAS_PAD - x;
  return (
    <div className="scroll-x">
      <svg role="img" aria-label={`Connectivity of ${bus}`} viewBox={`${x} ${top} ${w} ${height}`} style={{ display: 'block', width: '100%', minWidth: Math.min(w, Math.max(420, w * 0.6)), maxWidth: w, fontSize: 15 }}>
        {g.lines.map((l, i) => {
          const points = l.points.map(([px, py]): Point => [px, y(py)]);
          const [tx, ty] = points[points.length - 1];
          return <g key={i} stroke={shade(l.color)} strokeWidth="2" fill="none"><path d={pathD(points)} strokeDasharray={l.dashed ? '6 5' : undefined} />{l.arrow && <circle cx={tx} cy={ty} r="4" fill={shade(l.color)} />}</g>;
        })}
        {g.boxes.map((b) => (
          <g key={b.bus}>
            <rect x={b.x} y={y(b.y)} width={b.w} height={BAR_H} rx="4" fill={tint(b.fill)} stroke={shade(b.color)} />
            <text x={b.x + 16} y={y(b.y) + BAR_H / 2 + 5} fill={shade(b.color)}><tspan fontWeight="700">{b.bus}</tspan></text>
          </g>
        ))}
        {g.cards.map((c) => (
          <g key={c.id}>
            <rect x={c.x} y={y(c.y)} width={CARD_W} height={CARD_H} rx="6" style={{ fill: 'var(--panel)', stroke: 'var(--line-strong)' }} />
            <text x={c.x + CARD_W / 2} y={y(c.y) + CARD_H / 2 - 3} textAnchor="middle" fontWeight="700" style={{ fill: 'var(--text)' }}>{c.id}</text>
            <text x={c.x + CARD_W / 2} y={y(c.y) + CARD_H / 2 + 18} textAnchor="middle" fontSize="13" style={{ fill: 'var(--muted)' }}>{c.title.length > 26 ? `${c.title.slice(0, 25)}…` : c.title}</text>
          </g>
        ))}
        {g.labels.map((l) => <text key={l.bus} x={l.x + l.w / 2} y={y(l.y) + 13} textAnchor="middle" fontSize="13" fill={shade(l.color)}>{l.text}</text>)}
      </svg>
    </div>
  );
}
