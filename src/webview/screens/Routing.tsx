import { useMemo, useState, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { Page, PageHead, Panel } from '../components/ui';
import { Go } from '../lib/router';
import { carrierBuses, list, nextRole, realizationsOf, roleOf, routingIssues } from '../lib/routing';
import { useProject } from '../model/store';
import type { Role } from '../model/types';

const LEDE =
  'Each row is a logical message, each column a device. Click a cell to cycle through none, publish and subscribe. ' +
  'Under each role is the bus that carries the message to that device. A publisher lists every bus it sends the message on.';

const WORD: Record<Role, string> = { '': 'no role', P: 'publishes', S: 'subscribes' };
const LABEL: Record<Role, string> = { '': '–', P: 'PUB', S: 'SUB' };

/** Matrix headers in the design are larger and brighter than the shared table headers. */
const headStyle: CSSProperties = { fontSize: 13, fontWeight: 600, letterSpacing: 0, textTransform: 'none', color: 'var(--text)', verticalAlign: 'bottom', padding: '6px 8px' };
const cellPad: CSSProperties = { padding: '6px 8px', verticalAlign: 'middle' };

function cellStyle(role: Role, noBus: boolean): CSSProperties {
  const line = role && noBus ? 'var(--error)' : role === 'P' ? 'var(--accent)' : role === 'S' ? 'var(--warn)' : 'var(--line)';
  return {
    width: 112,
    minHeight: 48,
    padding: '5px 6px',
    borderRadius: 4,
    fontWeight: 500,
    border: `1px solid ${line}`,
    background: role === 'P' ? 'var(--accent)' : 'transparent',
    color: role === 'P' ? 'var(--on-accent)' : role === 'S' ? 'var(--warn)' : 'var(--muted)',
  };
}

export function Routing({ param }: ScreenProps) {
  const { project, update } = useProject();
  const [bus, setBus] = useState(() => (param && project.buses.some((b) => b.name === param) ? param : ''));
  const [device, setDevice] = useState(() => (param && project.devices.some((d) => d.id === param) ? param : ''));
  const [openOnly, setOpenOnly] = useState(false);

  const issues = useMemo(() => routingIssues(project), [project]);
  const flagged = useMemo(() => new Set(issues.map((i) => i.messageId)), [issues]);

  const devices = device ? project.devices.filter((d) => d.id === device) : project.devices;
  const messages = project.messages.filter(
    (m) =>
      (!bus || realizationsOf(project, m.id).some((r) => r.bus === bus)) &&
      (!openOnly || flagged.has(m.id)),
  );

  const cycle = (messageId: string, deviceId: string) =>
    update((p) => {
      const next = nextRole(roleOf(p, messageId, deviceId));
      const row = { ...(p.roles[messageId] ?? {}) };
      if (next) row[deviceId] = next;
      else delete row[deviceId];
      return { ...p, roles: { ...p.roles, [messageId]: row } };
    });

  const summary =
    issues.length === 0
      ? 'All messages have one publisher and at least one subscriber.'
      : issues.length === 1
        ? '1 open check'
        : `${issues.length} open checks`;

  return (
    <Page>
      <PageHead title="Publish / subscribe matrix" lede={LEDE}>
        <div style={{ display: 'flex', gap: 18, fontSize: 13, alignItems: 'center' }}>
          <div className="row">
            <span className="mono" style={{ padding: '2px 8px', borderRadius: 3, background: 'var(--accent)', color: 'var(--on-accent)', fontWeight: 500 }}>PUB</span>
            publishes
          </div>
          <div className="row">
            <span className="mono" style={{ padding: '1px 8px', borderRadius: 3, border: '1px solid var(--warn)', color: 'var(--warn)' }}>SUB</span>
            subscribes
          </div>
        </div>
      </PageHead>

      <div className="cols">
        <section className="panel main" style={{ padding: '12px 18px 14px' }}>
          <div className="scroll-x">
            <table className="t" style={{ minWidth: 860 }}>
              <thead>
                <tr>
                  <th scope="col" style={{ ...headStyle, width: '30%', textAlign: 'left' }}>Logical message</th>
                  {devices.map((d) => (
                    <th key={d.id} scope="col" style={{ ...headStyle, width: `${70 / Math.max(devices.length, 1)}%`, textAlign: 'center' }}>
                      <Go to="devices" param={d.id}>{d.id}</Go>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {messages.length === 0 && (
                  <tr>
                    <td colSpan={devices.length + 1} className="muted" style={cellPad}>No messages match the filter.</td>
                  </tr>
                )}
                {messages.map((m) => (
                  <tr key={m.id} className={param === m.id ? 'selected' : undefined}>
                    <th scope="row" style={cellPad}>
                      <div><Go to="messages" param={m.id}>{m.name}</Go></div>
                      <div className="mono muted" style={{ fontWeight: 400 }}>{m.id}</div>
                    </th>
                    {devices.map((d) => {
                      const role = roleOf(project, m.id, d.id);
                      const buses = role ? carrierBuses(project, m.id, d.id) : [];
                      const busText = !role ? '' : buses.length ? list(buses) : 'no bus';
                      return (
                        <td key={d.id} style={cellPad}>
                          <div style={{ display: 'flex', justifyContent: 'center' }}>
                            <button
                              type="button"
                              className="mono"
                              style={cellStyle(role, role !== '' && buses.length === 0)}
                              aria-label={`${d.id} ${WORD[role]} ${m.name}${role ? ' on ' + busText : ''}`}
                              onClick={() => cycle(m.id, d.id)}
                            >
                              <span style={{ display: 'block' }}>{LABEL[role]}</span>
                              <span style={{ display: 'block', fontSize: 11, fontWeight: 400 }}>{busText}</span>
                            </button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="aside" style={{ flexBasis: 280 }}>
          <section className="panel" aria-labelledby="routing-checks">
            <h2 id="routing-checks" style={{ marginBottom: 4 }}>Consistency checks</h2>
            <div className="muted" style={{ fontSize: 13, marginBottom: 12 }} aria-live="polite">{summary}</div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }} aria-label="Open checks">
              {issues.map((issue, i) => (
                <li key={`${issue.messageId}-${i}`} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--warn)" strokeWidth="1.5" style={{ flex: '0 0 16px', marginTop: 2 }}>
                    <path d="M8 2 14.5 13.5h-13z" />
                    <path d="M8 6.5v3.5M8 12v.2" />
                  </svg>
                  <div>
                    <div style={{ fontWeight: 500 }}>
                      <span className="sr-only">{issue.level}: </span>
                      {issue.name}
                    </div>
                    <div className="secondary">{issue.text}</div>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <Panel title="Filter">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Bus or link</span>
                <select value={bus} onChange={(e) => setBus(e.target.value)} style={{ padding: 8 }}>
                  <option value="">All buses</option>
                  {project.buses.map((b) => (
                    <option key={b.name} value={b.name}>{b.name}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted">Device</span>
                <select value={device} onChange={(e) => setDevice(e.target.value)} style={{ padding: 8 }}>
                  <option value="">All devices</option>
                  {project.devices.map((d) => (
                    <option key={d.id} value={d.id}>{d.id}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} style={{ width: 16, height: 16 }} />
                Only rows with open checks
              </label>
            </div>
          </Panel>
        </aside>
      </div>
    </Page>
  );
}
