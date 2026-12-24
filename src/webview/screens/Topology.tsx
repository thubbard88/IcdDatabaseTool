import { useId, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { Page, PageHead } from '../components/ui';
import { useProject } from '../model/store';
import { Go } from '../lib/router';
import { list } from '../lib/routing';
import { BAR_H, CARD_H, CARD_W, LABEL_H, pathD, topology, type BusEntry } from '../lib/topology';

const LEDE = 'How the LRUs are wired. Bars are shared buses; arrows are single-transmitter links.';
const NOTE = 'Select a device or bus to list the messages it carries.';

const selectedRing: CSSProperties = { outline: '2px solid var(--text)', outlineOffset: 3 };

function describe(e: BusEntry): string {
  if (e.shape === 'link' && e.from && e.to) return `${e.kind}. Link from ${e.from} to ${e.to}.`;
  const draft = e.draft ? ' Draft.' : '';
  if (!e.devices.length) return `${e.kind}.${draft} No devices attached.`;
  return `${e.kind}.${draft} ${e.shape === 'bar' ? 'Shared by' : 'Attached to'} ${list(e.devices)}.`;
}

export function Topology({ param }: ScreenProps) {
  const { project } = useProject();
  const g = topology(project);
  const b = g.bounds;
  const uid = useId().replace(/:/g, '');
  const arrowColors = [...new Set(g.lines.filter((l) => l.arrow).map((l) => l.color))];
  const markerId = (color: string) => `${uid}-arrow-${arrowColors.indexOf(color)}`;
  const at = (x: number, y: number): CSSProperties => ({ position: 'absolute', left: x - b.x, top: y - b.y });

  return (
    <Page>
      <PageHead title="Device connectivity" lede={LEDE}>
        <Go to="messages" style={{ fontSize: 14 }}>Open message editor</Go>
      </PageHead>

      <div className="scroll-x" role="region" aria-label="Connectivity diagram, scrolls horizontally" tabIndex={0}>
        <div data-testid="topology-canvas" style={{ position: 'relative', width: b.w, height: b.h, fontSize: 16 }}>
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
                  <path d="M0 0 L4 2 L0 4 Z" fill={c} stroke="none" />
                </marker>
              ))}
            </defs>
            {g.lines.map((l, i) => (
              <path
                key={i}
                data-bus={l.bus}
                d={pathD(l.points)}
                stroke={l.color}
                strokeLinecap={l.dashed ? undefined : 'round'}
                strokeLinejoin="round"
                strokeDasharray={l.dashed ? '6 5' : undefined}
                markerEnd={l.arrow ? `url(#${markerId(l.color)})` : undefined}
              />
            ))}
          </svg>

          {g.cards.map((c) => (
            <Go
              key={c.id}
              to="devices"
              param={c.id}
              aria-current={param === c.id ? 'true' : undefined}
              style={{
                ...at(c.x, c.y), width: CARD_W, height: CARD_H, boxSizing: 'border-box', padding: 8,
                display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
                background: 'var(--panel)', border: '1px solid #5a5f6b', borderRadius: 6,
                color: 'var(--text)', textDecoration: 'none',
                ...(param === c.id ? selectedRing : {}),
              }}
            >
              <span><b>{c.id}</b><br /><span style={{ fontSize: 14, color: 'var(--text-2)' }}>{c.title}</span></span>
            </Go>
          ))}

          {g.boxes.map((x) => (
            <div
              key={x.bus}
              style={{
                ...at(x.x, x.y), width: x.w, height: BAR_H, boxSizing: 'border-box', padding: '0 16px',
                display: 'flex', alignItems: 'center', background: x.fill,
                border: `1px ${x.kind === 'stub' ? 'dashed' : 'solid'} ${x.color}`, borderRadius: 4, fontSize: 14,
                ...(param === x.bus ? selectedRing : {}),
              }}
            >
              <span>
                <Go to="buses" param={x.bus} aria-current={param === x.bus ? 'true' : undefined} style={{ color: 'inherit', fontWeight: 700 }}>{x.bus}</Go>
                {' · '}{x.summary}
              </span>
            </div>
          ))}

          {g.labels.map((l) => (
            <Go
              key={l.bus}
              to="buses"
              param={l.bus}
              aria-current={param === l.bus ? 'true' : undefined}
              style={{
                ...at(l.x, l.y), width: l.w, textAlign: 'center', fontSize: 13, lineHeight: `${LABEL_H}px`,
                color: l.color, textDecoration: 'none', ...(param === l.bus ? selectedRing : {}),
              }}
            >
              {l.text}
            </Go>
          ))}
        </div>
      </div>

      <p style={{ fontSize: 13, lineHeight: '20px', color: 'var(--muted)', margin: 0 }}>{NOTE}</p>

      <section className="sr-only" aria-labelledby={`${uid}-alt`}>
        <h2 id={`${uid}-alt`}>Buses and attached devices</h2>
        <ul data-testid="topology-text">
          {g.entries.map((e) => (
            <li key={e.bus}><Go to="buses" param={e.bus}>{e.bus}</Go>: {describe(e)}</li>
          ))}
        </ul>
      </section>
    </Page>
  );
}
