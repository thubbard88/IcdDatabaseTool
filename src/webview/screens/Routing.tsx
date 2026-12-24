import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { StatusBadge } from '../components/interfaces/RouteChanges';
import { RouteInspector, type Inspected } from '../components/interfaces/RouteInspector';
import { Page, PageHead, Panel } from '../components/ui';
import { evaluateRoute, explainIssue, subscriptionsOf } from '../lib/interfaces';
import { Go, type Target } from '../lib/router';
import { carrierBuses, deviceById, list, messageById, nextRole, publishersOf, realizationsOf, roleOf, routingIssues } from '../lib/routing';
import { useProject } from '../model/store';
import type { Project, Role } from '../model/types';

const LEDE =
  'Each row is a logical message, each column a device. Click a cell to cycle through none, publish and subscribe. ' +
  'Under each role is the bus that carries the message to that device. A publisher lists every bus it sends the message on. ' +
  'The status below a subscription says whether hardware and wiring deliver it. Press it to see why. Setting a role never wires anything: Topology shows what is still to be wired as a dashed line.';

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

/** The cell a link points at, and what is no longer as the link says. */
export function openTarget(p: Project, param: string | undefined, target: Target | undefined): { at?: Inspected; notes: string[] } {
  if (!target || !(target.publisher || target.receiver || target.realization)) return { notes: [] };
  const notes: string[] = [];
  const realization = p.realizations.find((r) => r.id === target.realization);
  if (target.realization && !realization) notes.push(`Realization ${target.realization} no longer exists.`);
  const m = messageById(p, param ?? realization?.messageId ?? '');
  if (!m) return { notes: [...notes, param ? `Message ${param} no longer exists. Choose another in the matrix.` : 'The message it belonged to is not known. Choose one in the matrix.'] };
  const cell = (id: string | undefined, role: Role, verb: string) => {
    if (!id) return undefined;
    if (!deviceById(p, id)) notes.push(`${id} is no longer a device in this project.`);
    else if (roleOf(p, m.id, id) !== role) notes.push(`${id} no longer ${verb} ${m.name}.`);
    return deviceById(p, id)?.id;
  };
  const publisher = cell(target.publisher, 'P', 'publishes');
  const receiver = cell(target.receiver, 'S', 'subscribes to');
  const pubs = publishersOf(p, m);
  const device = receiver ?? publisher ?? (!target.receiver && !target.publisher && pubs.length === 1 ? pubs[0] : undefined);
  return { at: { messageId: m.id, ...(device ? { device } : {}), ...(realization ? { realization: realization.id } : {}) }, notes };
}

/** Says what a role just set does and does not do, with the way to the drawing and to the ports. */
function AfterRole({ project: p, messageId, device }: { project: Project; messageId: string; device: string }) {
  const m = messageById(p, messageId);
  if (!m || !deviceById(p, device)) return null;
  const role = roleOf(p, messageId, device);
  if (!role) return <p className="callout">{device} has no role in {m.name} now.</p>;
  const buses = carrierBuses(p, messageId, device);
  return (
    <p className={`callout${buses.length ? '' : ' warn'}`}>
      {device} now {role === 'P' ? 'publishes' : 'subscribes to'} {m.name}.{' '}
      {buses.length ? `${role === 'P' ? 'It can send it' : 'It receives it'} on ${list(buses)}.` : `No wiring carries it ${role === 'P' ? 'from' : 'to'} ${device} yet, because a role wires nothing.`}{' '}
      <Go to="topology" param={m.id} target={role === 'P' ? { publisher: device } : { receiver: device }}>Show on Topology</Go>
      {!buses.length && <> · <Go to="devices" param={device}>Wire the ports of {device}</Go></>}
    </p>
  );
}

export function Routing({ param, target }: ScreenProps) {
  const { project, update } = useProject();
  const [bus, setBus] = useState(() => (param && project.buses.some((b) => b.name === param) ? param : ''));
  const [device, setDevice] = useState(() => (param && project.devices.some((d) => d.id === param) ? param : ''));
  const [openOnly, setOpenOnly] = useState(false);

  const [opened, setOpened] = useState(() => openTarget(project, param, target));
  const { at, notes } = opened;
  const heading = useRef<HTMLHeadingElement>(null);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const cellKey = (messageId: string, deviceId = '') => `${messageId}/${deviceId}`;
  /** Where the focus goes once the cell or the inspector has been drawn. */
  const focus = useRef<'cell' | 'inspector' | undefined>(opened.at ? 'cell' : undefined);

  const [followed, setFollowed] = useState({ param, target });
  if (followed.param !== param || followed.target !== target) {
    setFollowed({ param, target });
    if (target) {
      // A filter must not hide the cell the link is about.
      setBus('');
      setDevice('');
      setOpenOnly(false);
      setOpened(openTarget(project, param, target));
    }
  }
  useEffect(() => {
    if (target) focus.current = 'cell';
  }, [param, target]);
  useEffect(() => {
    if (!focus.current) return;
    const cell = at && cells.current.get(cellKey(at.messageId, at.device));
    (focus.current === 'cell' ? cell ?? heading.current : heading.current)?.focus();
    focus.current = undefined;
  }, [opened, at]);

  const inspect = (next: Inspected) => {
    focus.current = 'inspector';
    setOpened({ at: next, notes: [] });
  };
  const close = () => {
    if (at) cells.current.get(cellKey(at.messageId, at.device))?.focus();
    setOpened({ notes: [] });
  };

  const routes = useMemo(() => new Map(subscriptionsOf(project).map(({ message, receiver }) => [`${message.id}/${receiver}`, evaluateRoute(project, message.id, receiver)])), [project]);
  const issues = useMemo(() => routingIssues(project).map((i) => explainIssue(project, i)), [project]);
  const flagged = useMemo(() => new Set(issues.map((i) => i.messageId)), [issues]);

  const devices = device ? project.devices.filter((d) => d.id === device) : project.devices;
  const messages = project.messages.filter(
    (m) =>
      (!bus || realizationsOf(project, m.id).some((r) => r.bus === bus)) &&
      (!openOnly || flagged.has(m.id)),
  );

  /** The role set last, for as long as this screen is open: what it leads to is worked out from the project as it is now. */
  const [changed, setChanged] = useState<{ messageId: string; device: string }>();
  const cycle = (messageId: string, deviceId: string) => {
    setChanged({ messageId, device: deviceId });
    // What a link said about a role may no longer be so.
    if (notes.length) setOpened({ at, notes: [] });
    update((p) => {
      const next = nextRole(roleOf(p, messageId, deviceId));
      const row = { ...(p.roles[messageId] ?? {}) };
      if (next) row[deviceId] = next;
      else delete row[deviceId];
      return { ...p, roles: { ...p.roles, [messageId]: row } };
    });
  };

  const summary =
    project.messages.length === 0
      ? 'No messages to check yet.'
    : issues.length === 0
      ? 'All messages have one publisher and at least one subscriber.'
      : issues.length === 1
        ? '1 open check'
        : `${issues.length} open checks`;

  return (
    <Page>
      <PageHead title="Publish / subscribe matrix" lede={LEDE}>
        <Go to="topology" style={{ fontSize: 14 }}>See it on Topology</Go>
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

      {target?.finding && <p style={{ fontSize: 13 }}><Go to="checks" target={{ finding: target.finding }}>Back to the finding</Go></p>}
      <div role="status">{changed && <AfterRole project={project} {...changed} />}</div>
      {!at && notes.map((n) => <p key={n} className="callout warn" role="status">{n}</p>)}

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
                    <td colSpan={devices.length + 1} className="muted" style={cellPad}>{project.messages.length ? 'No messages match the filter.' : 'No messages yet.'}</td>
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
                      const route = routes.get(`${m.id}/${d.id}`);
                      const here = at?.messageId === m.id && at.device === d.id;
                      const keep = (el: HTMLButtonElement | null) => { if (el) cells.current.set(cellKey(m.id, d.id), el); else cells.current.delete(cellKey(m.id, d.id)); };
                      const busText = !role ? '' : buses.length ? list(buses) : 'no bus';
                      return (
                        <td key={d.id} style={here ? { ...cellPad, outline: '2px solid var(--accent)', outlineOffset: -2 } : cellPad}>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                            <button
                              type="button"
                              ref={role ? undefined : keep}
                              className="mono"
                              style={cellStyle(role, role !== '' && buses.length === 0)}
                              aria-label={`${d.id} ${WORD[role]} ${m.name}${role ? ' on ' + busText : ''}`}
                              onClick={() => cycle(m.id, d.id)}
                            >
                              <span style={{ display: 'block' }}>{LABEL[role]}</span>
                              <span style={{ display: 'block', fontSize: 11, fontWeight: 400 }}>{busText}</span>
                            </button>
                            {role && (
                              <button
                                type="button" ref={keep} aria-expanded={here}
                                aria-label={route ? `Inspect ${m.name} at ${d.id}: ${route.status}${route.status === 'Realized' && !route.confirmed ? ', capabilities not confirmed' : ''}` : `Inspect ${m.name} at ${d.id}`}
                                style={{ minHeight: 24, padding: 2, border: 0, background: 'transparent', color: 'var(--text-2)', fontSize: 11 }}
                                onClick={() => (here ? close() : inspect({ messageId: m.id, device: d.id }))}
                              >
                                {route ? <StatusBadge status={route.status} /> : <span style={{ textDecoration: 'underline' }}>Details</span>}
                                {route?.status === 'Realized' && !route.confirmed && <span className="muted" style={{ display: 'block' }}>not confirmed</span>}
                              </button>
                            )}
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
          {at && <RouteInspector at={at} notes={notes} headingRef={heading} onSelect={inspect} onClose={close} />}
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
