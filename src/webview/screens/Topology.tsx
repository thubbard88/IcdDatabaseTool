import { useId, useState, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { Page, PageHead } from '../components/ui';
import { useProject } from '../model/store';
import { Go } from '../lib/router';
import { devicesOn, list, plural } from '../lib/routing';
import { BAR_H, CARD_H, CARD_W, LABEL_H, pathD, topology, type BusEntry } from '../lib/topology';

const LEDE = 'How the LRUs are wired. Bars are shared buses; arrows are single-transmitter links.';
const NOTE = 'Select a device or bus to list the messages it carries.';

/** Buses switched off, kept while the panel is open so the choice survives a visit to another screen. */
let rememberedHidden: ReadonlySet<string> = new Set();
let rememberedOnlyConnected = false;

const selectedRing: CSSProperties = { outline: '2px solid var(--text)', outlineOffset: 3 };

function describe(e: BusEntry): string {
  if (e.shape === 'link' && e.from && e.to) return `${e.kind}. Link from ${e.from} to ${e.to}.`;
  const draft = e.draft ? ' Draft.' : '';
  if (!e.devices.length) return `${e.kind}.${draft} No devices attached.`;
  return `${e.kind}.${draft} ${e.shape === 'bar' ? 'Shared by' : 'Attached to'} ${list(e.devices)}.`;
}

export function Topology({ param }: ScreenProps) {
  const { project } = useProject();
  const [hidden, setHiddenState] = useState(rememberedHidden);
  const [onlyConnected, setOnlyConnectedState] = useState(rememberedOnlyConnected);
  const setHidden = (next: ReadonlySet<string>) => { rememberedHidden = next; setHiddenState(next); };
  const setOnlyConnected = (next: boolean) => { rememberedOnlyConnected = next; setOnlyConnectedState(next); };

  const all = project.buses.map((x) => x.name);
  const visible = new Set(all.filter((name) => !hidden.has(name)));
  const protocols = [...new Set(project.buses.map((x) => x.protocol))];
  const toggle = (names: string[], show: boolean) => {
    const next = new Set(hidden);
    for (const name of names) show ? next.delete(name) : next.add(name);
    setHidden(next);
  };
  const g = topology(project, { buses: visible, onlyConnected });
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

      <section className="panel" aria-labelledby={`${uid}-show`}>
        <div className="panel-head">
          <h2 id={`${uid}-show`}>Buses shown</h2>
          <span className="note" role="status">{visible.size} of {plural(all.length, 'bus', 'buses')}, {plural(g.cards.length, 'device')}</span>
          <div className="row">
            <button type="button" className="btn" onClick={() => setHidden(new Set())} disabled={hidden.size === 0}>Show all</button>
            <button type="button" className="btn" onClick={() => setHidden(new Set(all))} disabled={visible.size === 0}>Hide all</button>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px 32px' }}>
          {protocols.map((protocol) => {
            const names = project.buses.filter((x) => x.protocol === protocol).map((x) => x.name);
            const on = names.filter((name) => visible.has(name)).length;
            return (
              <fieldset key={protocol} style={{ border: 0, margin: 0, padding: 0, minWidth: 180 }}>
                <legend style={{ padding: 0, marginBottom: 6 }}>
                  <label className="topo-check" style={{ fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={on === names.length}
                      ref={(el) => { if (el) el.indeterminate = on > 0 && on < names.length; }}
                      onChange={(e) => toggle(names, e.target.checked)}
                    />
                    All {protocol}
                  </label>
                </legend>
                {project.buses.filter((x) => x.protocol === protocol).map((bus) => (
                  <label key={bus.name} className="topo-check" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0 4px 20px', fontSize: 13 }}>
                    <input type="checkbox" checked={visible.has(bus.name)} onChange={(e) => toggle([bus.name], e.target.checked)} />
                    <span className="dot" style={{ background: bus.color }} aria-hidden="true" />
                    <span>{bus.name}</span>
                    <span className="muted">{plural(devicesOn(project, bus.name).length, 'device')}{bus.draft ? ', draft' : ''}</span>
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13 }}>
          <input type="checkbox" checked={onlyConnected} onChange={(e) => setOnlyConnected(e.target.checked)} />
          Hide devices that are on none of the buses shown
        </label>
      </section>

      {project.devices.length + all.length > 0 && <><div className="scroll-x" role="region" aria-label="Connectivity diagram, scrolls horizontally" tabIndex={0}>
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

      <p style={{ fontSize: 13, lineHeight: '20px', color: 'var(--muted)', margin: 0 }}>{NOTE}</p></>}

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
