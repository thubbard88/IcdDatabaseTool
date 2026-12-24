import { useState } from 'react';
import type { ScreenProps } from '../App';
import { Page, PageHead, Panel } from '../components/ui';
import { busLoad } from '../lib/busLoad';
import { Go } from '../lib/router';
import { devicesOn, plural, trafficOn } from '../lib/routing';
import { useProject } from '../model/store';
import type { Bus, Device, Project } from '../model/types';

const LEDE =
  'Define each bus, its electrical and protocol settings, and which device ports attach to it. Loading is computed from the messages assigned in Routing.';
const ONE_DEVICE = 'Only one device is attached. A link needs at least two.';

/** Buses that carry framed traffic. Discrete links (no bit rate) live on the Discretes screen. */
export const loadableBuses = (p: Project) => p.buses.filter((b) => b.bitRate !== undefined);

/** What a device does on this bus: its port role when the link sets one, otherwise its traffic. */
export function deviceRoleText(p: Project, d: Device, bus: Bus): string {
  const port = d.ports.find((x) => x.bus === bus.name);
  if (port?.role) return port.role;
  const { published, subscribed } = trafficOn(p, d.id, bus);
  const pub = published.length;
  const sub = subscribed.length;
  if (pub && sub) return `Publishes ${pub}, subscribes to ${sub}`;
  if (pub) return `Publishes ${plural(pub, 'message')}`;
  if (sub) return `Subscribes to ${sub}`;
  return 'No messages yet';
}

export function Buses({ param }: ScreenProps) {
  const { project } = useProject();
  const buses = loadableBuses(project);

  const [picked, setPicked] = useState<string | undefined>(param);
  const [lastParam, setLastParam] = useState(param);
  if (param !== lastParam) {
    setLastParam(param);
    if (param) setPicked(param);
  }
  const bus = buses.find((b) => b.name === picked) ?? buses[0];

  return (
    <Page>
      <PageHead title="Physical layer · buses and links" lede={LEDE}>
        <button type="button" className="btn" aria-disabled="true" title="Adding buses is not available yet">
          Add bus or link
        </button>
      </PageHead>

      <div className="cols">
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }} role="group" aria-label="Buses">
          {buses.map((b) => {
            const load = busLoad(project, b);
            const on = b.name === bus?.name;
            return (
              <button
                key={b.name}
                type="button"
                aria-pressed={on}
                onClick={() => setPicked(b.name)}
                style={{
                  textAlign: 'left',
                  background: on ? 'var(--selected)' : 'var(--panel)',
                  border: `1px solid ${on ? 'var(--accent)' : 'var(--line)'}`,
                  color: 'var(--text)',
                  borderRadius: 6,
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                  <span style={{ fontWeight: 600 }}>{b.name}</span>
                  <span className={'mono ' + (load.over ? 'error' : 'ok')}>{load.text}</span>
                </span>
                <span className="secondary" style={{ fontSize: 13 }}>
                  {b.kind}
                  {b.draft ? ' · draft' : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ flex: '999 1 600px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
          {bus ? <BusDetail project={project} bus={bus} /> : <Panel><p className="secondary">No buses with a bit rate are defined.</p></Panel>}
        </div>
      </div>
    </Page>
  );
}

function BusDetail({ project, bus }: { project: Project; bus: Bus }) {
  const load = busLoad(project, bus);
  const limit = bus.loadLimitPct;
  const tone = load.over ? 'error' : 'ok';
  const width = Math.min(100, Math.max(load.pct, load.pct > 0 ? 0.5 : 0));
  const devices = devicesOn(project, bus.name);

  return (
    <>
      <Panel title={`${bus.name} · settings`} actions={<span className="mono muted">{bus.id} · {bus.protocol}</span>}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '14px 16px', marginTop: 2 }}>
          {bus.settings.map(([label, value]) => (
            <label key={label} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
              <span className="muted">{label}</span>
              <input value={value} readOnly style={{ width: '100%', padding: '8px 10px', fontSize: 14 }} />
            </label>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 12, fontSize: 12 }}>
          These fields come from the {bus.protocol} protocol plugin. Other interface types show their own.
        </p>
      </Panel>

      <Panel title="Bus loading" actions={<span className="secondary" style={{ fontSize: 13 }}>{load.basis}</span>}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginBottom: 8 }}>
          <div className={tone} style={{ fontSize: 30, fontWeight: 600 }}>{load.text}</div>
          <div className="secondary" style={{ fontSize: 13 }}>{load.detail}</div>
        </div>
        <div
          role="img"
          aria-label={`Bus load ${load.text}${limit !== undefined ? `, limit ${limit}%` : ''}`}
          style={{ position: 'relative', height: 14, background: 'var(--ground)', border: '1px solid var(--line-strong)', borderRadius: 3 }}
        >
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${width}%`, background: `var(--${tone})`, borderRadius: 2 }} />
          {limit !== undefined && (
            <div style={{ position: 'absolute', left: `${limit}%`, top: -4, bottom: -4, width: 2, background: 'var(--warn)' }} />
          )}
        </div>
        <div className="muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, margin: '6px 0 14px' }}>
          <span>0%</span>
          {limit !== undefined && <span className="warn">limit {limit}%</span>}
          <span>100%</span>
        </div>
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 560 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '30%' }}>Message</th>
                <th scope="col" style={{ width: '20%' }}>Publisher</th>
                <th scope="col" style={{ width: '15%' }}>Rate</th>
                <th scope="col" style={{ width: '20%' }}>On the wire</th>
                <th scope="col" style={{ width: '15%' }}>Load</th>
              </tr>
            </thead>
            <tbody>
              {load.rows.map((r) => (
                <tr key={r.message.id}>
                  <th scope="row"><Go to="messages" param={r.message.id}>{r.message.name}</Go></th>
                  <td>{r.publisher}</td>
                  <td>{r.rate}</td>
                  <td className="mono">{r.wire}</td>
                  <td className="mono">{r.pct.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {load.rows.length === 0 && (
          <p className="secondary" style={{ fontSize: 13, padding: '8px 10px' }}>No messages are assigned to this bus yet.</p>
        )}
      </Panel>

      <Panel
        title="Attached devices"
        actions={
          <button type="button" className="btn" style={{ minHeight: 32, padding: '6px 12px' }} aria-disabled="true" title="Attaching devices is not available yet">
            Attach device
          </button>
        }
      >
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
          {devices.map((d) => (
            <li key={d.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', alignItems: 'baseline' }}>
              <span style={{ flex: '0 0 90px', fontWeight: 500 }}>{d.id}</span>
              <span className="mono secondary" style={{ flex: '0 0 110px' }}>
                {d.ports.filter((x) => x.bus === bus.name).map((x) => x.name).join(', ')}
              </span>
              <span className="secondary">{deviceRoleText(project, d, bus)}</span>
            </li>
          ))}
        </ul>
        {devices.length < 2 && (
          <p className="warn" style={{ marginTop: 12, fontSize: 13 }}>
            {devices.length === 0 ? 'No devices are attached. A link needs at least two.' : ONE_DEVICE}
          </p>
        )}
        <p style={{ marginTop: 14, fontSize: 13 }}>
          <Go to="topology" param={bus.name}>See on the connectivity diagram</Go>
        </p>
      </Panel>
    </>
  );
}
