import { useId, type CSSProperties } from 'react';
import type { Caption } from '../../lib/arrange';
import { curveD, type Flow, type FlowLine } from '../../../core/flows';
import type { Lit } from '../../lib/lanes';
import { messagesAt } from '../../../core/lookup';
import { FRAME_PAD, type RedundancyFrame } from '../../lib/redundancyFrames';
import { Go } from '../../lib/router';
import { busScreen, list, roleOf } from '../../../core/routing';
import { shade, tint } from '../../lib/shade';
import { calledWithSource } from '../../../core/sources';
import { BAR_H, CARD_H, CARD_W, dropLabel, LABEL_H, lineD, linkLabel, type Bounds, type Line, type TopologyGeometry } from '../../../core/topology';
import { useProject } from '../../model/store';

const selectedRing: CSSProperties = { outline: '2px solid var(--text)', outlineOffset: 3 };

/** The drawing of a small aircraft, with every LRU and bus at the place the project keeps for it. */
export function PlacedDrawing({ g, b, frames, captions = [], lines, lit, sent, sources, chosen, ringed, pick, picked, onPair }: {
  g: TopologyGeometry;
  b: Bounds;
  frames: RedundancyFrame[];
  /** Names of the subsystems, where the LRUs stand by subsystem. */
  captions?: Caption[];
  /** What nothing delivers yet. */
  lines: FlowLine[];
  lit?: Lit;
  /** Lines on which the chosen LRU gets a message of several sources, by their labels, and those deliveries. */
  sent: ReadonlySet<string>;
  sources: Flow[];
  chosen?: string;
  ringed: (bus: string) => boolean;
  pick: (name: string) => object;
  picked?: FlowLine;
  onPair: (line: FlowLine) => void;
}) {
  const { project } = useProject();
  const uid = useId().replace(/:/g, '');
  const arrowColors = [...new Set(g.lines.filter((l) => l.arrow).map((l) => l.color))];
  const markerId = (color: string) => `${uid}-arrow-${arrowColors.indexOf(color)}`;
  const at = (x: number, y: number): CSSProperties => ({ position: 'absolute', left: x - b.x, top: y - b.y });
  const tone = (on: boolean) => (!lit ? '' : on ? 'lit' : 'faint');
  /** Whether a line joins what is chosen: to its bus, or two LRUs to each other. */
  const met = ({ bus, label = '', arrow }: Line) => {
    if (!lit?.buses.has(bus)) return !lit;
    const own = [...lit.devices].filter((d) => lit.joined(d, bus));
    return arrow ? own.some((a) => own.some((z) => label === linkLabel(a, z, bus))) : own.some((d) => label.startsWith(dropLabel(d, bus)));
  };
  const roles = (id: string) => {
    const n = (role: 'P' | 'S') => messagesAt(project, id).filter((m) => roleOf(project, m.id, id) === role).length;
    return `Publishes ${n('P')}, receiver of ${n('S')}`;
  };

  return (
    <>
      <svg
        aria-hidden="true"
        width={b.w}
        height={b.h}
        viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}
        style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', fill: 'none', strokeWidth: 2 }}
      >
        <defs>
          {arrowColors.map((c) => (
            <marker key={c} id={markerId(c)} orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible">
              <path d="M0 0 L4 2 L0 4 Z" fill={shade(c)} stroke="none" />
            </marker>
          ))}
        </defs>
        {g.lines.map((l, i) => (
          <path
            key={i}
            data-bus={l.bus}
            className={l.label && sent.has(l.label) ? undefined : tone(met(l))}
            d={lineD(l)}
            strokeWidth={l.label && sent.has(l.label) ? 5 : undefined}
            stroke={shade(l.color)}
            strokeLinecap={l.dashed ? undefined : 'round'}
            strokeLinejoin="round"
            strokeDasharray={l.dashed ? '6 5' : undefined}
            markerEnd={l.arrow ? `url(#${markerId(l.color)})` : undefined}
          />
        ))}
      </svg>

      {frames.map((f) => f.members.some((x) => g.cards.some((c) => c.id === x)) && (
        <div key={f.group} aria-hidden="true" className={`topo-group${f.foot ? ' foot' : ''}`} style={{ ...at(f.x, f.y), width: f.w, height: f.h, padding: `4px ${FRAME_PAD}px` }}>{f.group}</div>
      ))}

      {captions.map((c) => (
        <div key={`${c.subsystem} ${c.x} ${c.y}`} className="topo-head" style={{ ...at(c.x, c.y), height: 20, width: c.w }}>
          <div className="one" title={c.name}><Go to="topology" target={{ subsystem: c.subsystem }} title={`Show ${c.name} and its neighbours`}>{c.name}{c.more && ', continued'}</Go></div>
        </div>
      ))}

      {lines.length > 0 && (
        <svg
          aria-hidden="true" width={b.w} height={b.h} viewBox={`${b.x} ${b.y} ${b.w} ${b.h}`}
          style={{ position: 'absolute', left: 0, top: 0, fill: 'none', strokeWidth: 2, pointerEvents: 'none' }}
        >
          <defs>
            <marker id={`${uid}-flow`} orient="auto" markerWidth="5" markerHeight="5" refX="2" refY="2" overflow="visible"><path d="M0 0 L4 2 L0 4 Z" style={{ fill: 'var(--error)' }} stroke="none" /></marker>
          </defs>
          {lines.map((l) => (
            <path
              key={`${l.from}/${l.to}`} data-flow={`${l.from} to ${l.to}`} d={curveD(l.curve)} strokeDasharray="10 4 2 4"
              style={{ stroke: 'var(--error)', strokeWidth: l === picked || l.flows.some((f) => sources.includes(f)) ? 4 : 2 }} markerEnd={`url(#${uid}-flow)`}
            />
          ))}
        </svg>
      )}

      {g.boxes.map((x) => (
        <div
          key={x.bus} {...pick(x.bus)} className={`topo-pick topo-box ${tone(!lit || lit.buses.has(x.bus))}`} aria-label={x.bus} role="group"
          style={{
            ...at(x.x, x.y), width: x.w, height: BAR_H, boxSizing: 'border-box', padding: '0 16px',
            display: 'flex', alignItems: 'center', background: tint(x.fill),
            border: `1px ${x.kind === 'stub' ? 'dashed' : 'solid'} ${shade(x.color)}`, borderRadius: 4, fontSize: 14,
            ...(ringed(x.bus) ? selectedRing : {}),
          }}
        >
          <span>
            <Go to={busScreen(project, x.bus)} param={x.bus} aria-current={chosen === x.bus ? 'true' : undefined} style={{ color: 'inherit', fontWeight: 700 }}>{x.bus}</Go>
            {' · '}{x.summary}
          </span>
        </div>
      ))}

      {g.cards.map((c) => (
        <div
          key={c.id} {...pick(c.id)} className={`topo-pick topo-box topo-card ${tone(!lit || lit.devices.has(c.id))}`} aria-label={c.id} role="group"
          style={{
            ...at(c.x, c.y), width: CARD_W, height: CARD_H,
            background: 'var(--panel)', border: '1px solid var(--edge)', borderRadius: 6,
            color: 'var(--text)',
            ...(chosen === c.id ? selectedRing : {}),
          }}
        >
          <Go to="devices" param={c.id} aria-current={chosen === c.id ? 'true' : undefined} className="name" title={c.id}>{c.id}</Go>
          <span className="title" title={c.title}>{c.title}</span>
          <span className="roles">{roles(c.id)}</span>
        </div>
      ))}

      {g.labels.map((l) => (
        <div
          key={l.bus} {...pick(l.bus)} className={`topo-pick topo-box ${tone(!lit || lit.buses.has(l.bus))}`} aria-label={l.bus} role="group"
          style={{
            ...at(l.x, l.y), width: l.w, textAlign: 'center', fontSize: 13, lineHeight: `${LABEL_H}px`,
            color: shade(l.color), background: 'var(--ground)', ...(ringed(l.bus) ? selectedRing : {}),
          }}
        >
          <Go to={busScreen(project, l.bus)} param={l.bus} aria-current={chosen === l.bus ? 'true' : undefined} style={{ color: 'inherit', textDecoration: 'none' }}>{l.text}</Go>
        </div>
      ))}

      {lines.map((l) => (
        <button
          key={`${l.from}/${l.to}`} type="button" className="topo-flow" aria-pressed={l === picked}
          aria-label={`${l.from} to ${l.to}: ${list(l.flows.map((f) => calledWithSource(project, f.message)))} not delivered`} title={list(l.flows.map((f) => calledWithSource(project, f.message)))}
          style={{ left: l.label.x - b.x, top: l.label.y - b.y, width: l.label.w, height: l.label.h }}
          onClick={() => onPair(l)}
        >
          {l.flows.length} not delivered
        </button>
      ))}
    </>
  );
}
