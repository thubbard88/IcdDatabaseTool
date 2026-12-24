import { useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ScreenProps } from '../App';
import { CatalogueToolbar } from '../components/CatalogueControls';
import { RouteInspector, type Inspected } from '../components/interfaces/RouteInspector';
import { MatrixGrid, type MatrixHandle } from '../components/routing/MatrixGrid';
import { RoleCell } from '../components/routing/RoleCell';
import { Page, PageHead, Panel } from '../components/ui';
import { evaluateRoute, explainIssue, type RouteEvaluation } from '../lib/interfaces';
import { Go, type Target } from '../lib/router';
import { carrierBuses, deviceById, list, messageById, nextRole, plural, publishersOf, realizationsOf, roleOf, routingIssues } from '../lib/routing';
import { arrangeMessages, deviceTexts, findDevices, isLarge, matrixRows, type MessageGroup } from '../lib/routingMatrix';
import { useProject } from '../model/store';
import type { Device, Message, Project, Role } from '../model/types';

const LEDE =
  'Each row is a logical message, each column a device. Click a cell to cycle through none, publish and subscribe. ' +
  'Under each role is the bus that carries the message to that device. A publisher lists every bus it sends the message on. ' +
  'The status below a subscription says whether hardware and wiring deliver it. Press it to see why. Setting a role never wires anything: Topology shows what is still to be wired as a dashed line.';

const GROUPS: { value: MessageGroup; label: string }[] = [{ value: 'none', label: 'No grouping' }, { value: 'subsystem', label: 'Subsystem' }];
/** Checks listed before the rest is asked for. */
const FIRST = 20;

/** Matrix headers in the design are larger and brighter than the shared table headers. */
const headStyle: CSSProperties = { fontSize: 13, fontWeight: 600, letterSpacing: 0, textTransform: 'none', color: 'var(--text)', verticalAlign: 'bottom', padding: '6px 8px' };
const cellPad: CSSProperties = { padding: '6px 8px', verticalAlign: 'middle' };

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

const counted = (shown: number, all: number, what: string) => (shown === all ? plural(all, what) : `${shown} of ${plural(all, what)}`);

export function Routing({ param, target }: ScreenProps) {
  const { project, update } = useProject();
  const [bus, setBus] = useState(() => (param && project.buses.some((b) => b.name === param) ? param : ''));
  const [device, setDevice] = useState(() => (param && project.devices.some((d) => d.id === param) ? param : ''));
  const [openOnly, setOpenOnly] = useState(false);
  // A large project has searches as well, and draws only the part of the matrix in view.
  const large = isLarge(project);
  const [search, setSearch] = useState('');
  const [deviceSearch, setDeviceSearch] = useState('');
  const [group, setGroup] = useState<MessageGroup>('none');
  const [withRole, setWithRole] = useState(false);
  const [allIssues, setAllIssues] = useState(false);
  const grid = useRef<MatrixHandle>(null);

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
      setSearch('');
      setDeviceSearch('');
      setWithRole(false);
      setOpened(openTarget(project, param, target));
    }
  }
  useEffect(() => {
    if (target) focus.current = 'cell';
  }, [param, target]);
  // A link to a message alone brings its row into view.
  useEffect(() => {
    if (param && !target) grid.current?.show(param, undefined, false);
  }, [param, target]);
  /** Puts the focus on a cell. False when it is not in the matrix. */
  const reach = ({ messageId, device }: Inspected): boolean => {
    if (grid.current) return grid.current.show(messageId, device, device !== undefined) && device !== undefined;
    const cell = cells.current.get(cellKey(messageId, device));
    cell?.focus();
    return cell !== undefined;
  };
  useEffect(() => {
    if (!focus.current) return;
    if (focus.current === 'inspector' || !at || !reach(at)) heading.current?.focus();
    focus.current = undefined;
  }, [opened, at]);

  const inspect = (next: Inspected) => {
    focus.current = 'inspector';
    setOpened({ at: next, notes: [] });
  };
  const close = () => {
    if (at) reach(at);
    setOpened({ notes: [] });
  };

  /** How a subscription fares, worked out when its cell is first drawn. */
  const routeOf = useMemo(() => {
    const known = new Map<string, RouteEvaluation>();
    return (messageId: string, receiver: string) => {
      const key = cellKey(messageId, receiver);
      const route = known.get(key) ?? evaluateRoute(project, messageId, receiver);
      known.set(key, route);
      return route;
    };
  }, [project]);
  const issues = useMemo(() => routingIssues(project).map((i) => explainIssue(project, i)), [project]);
  const flagged = useMemo(() => new Set(issues.map((i) => i.messageId)), [issues]);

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

  // Typing stays quick: the boxes follow the keys and the matrix catches up. A cleared search counts at once, for links.
  const [lateSearch, lateDevices] = [useDeferredValue(search), useDeferredValue(deviceSearch)];
  const [forMessages, forDevices] = [search && lateSearch, deviceSearch && lateDevices];
  const rows = useMemo(() => (large ? matrixRows(project) : []), [project, large]);
  const texts = useMemo(() => (large ? deviceTexts(project) : new Map<string, string>()), [project, large]);
  const groups = useMemo(() => {
    const passes = (m: Message) => (!bus || realizationsOf(project, m.id).some((r) => r.bus === bus)) && (!openOnly || flagged.has(m.id));
    return large ? arrangeMessages(rows.filter((r) => passes(r.message)), forMessages, group) : [{ title: '', rows: project.messages.filter(passes) }];
  }, [project, large, rows, bus, openOnly, flagged, forMessages, group]);
  const messages = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const devices = useMemo(() => {
    const found = findDevices(device ? project.devices.filter((d) => d.id === device) : project.devices, texts, forDevices);
    if (!large || !withRole) return found;
    const used = new Set(messages.flatMap((m) => Object.entries(project.roles[m.id] ?? {}).flatMap(([id, role]) => (role ? [id] : []))));
    // A device stays while its role goes through none.
    return found.filter((d) => used.has(d.id) || d.id === changed?.device);
  }, [project, large, device, texts, forDevices, withRole, messages, changed]);

  const cellOf = (m: Message, d: Device, tabIndex?: number) => {
    const role = roleOf(project, m.id, d.id);
    const here = at?.messageId === m.id && at.device === d.id;
    const keep = (el: HTMLButtonElement | null) => { if (el) cells.current.set(cellKey(m.id, d.id), el); else cells.current.delete(cellKey(m.id, d.id)); };
    return {
      here,
      content: (
        <RoleCell
          message={m} device={d} role={role} buses={role ? carrierBuses(project, m.id, d.id) : []} route={role === 'S' ? routeOf(m.id, d.id) : undefined}
          here={here} keep={keep} tabIndex={tabIndex} compact={large}
          onCycle={() => cycle(m.id, d.id)} onInspect={() => (here ? close() : inspect({ messageId: m.id, device: d.id }))}
        />
      ),
    };
  };
  const nothing = project.messages.length ? 'No messages match the filter.' : 'No messages yet.';
  const shownIssues = large && !allIssues ? issues.slice(0, FIRST) : issues;

  const summary =
    project.messages.length === 0
      ? 'No messages to check yet.'
    : issues.length === 0
      ? 'All messages have one publisher and at least one subscriber.'
      : issues.length === 1
        ? '1 open check'
        : `${issues.length} open checks`;

  const filter = (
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
  );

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
          {large ? (
            <div>
              <CatalogueToolbar
                label="Search messages" search={search} placeholder="Name, ID, subsystem, signal, bus or device" onSearch={setSearch}
                groups={GROUPS} group={group} onGroup={setGroup}
              >
                <label className="field" style={{ flex: '1 1 220px' }}>
                  <span>Search devices</span>
                  <input type="search" value={deviceSearch} placeholder="Name, title, type, bus or message" onChange={(e) => setDeviceSearch(e.target.value)} />
                </label>
                <label className="row" style={{ minHeight: 36, fontSize: 13 }}>
                  <input type="checkbox" checked={withRole} onChange={(e) => setWithRole(e.target.checked)} style={{ width: 16, height: 16 }} />
                  Only devices with a role in these messages
                </label>
              </CatalogueToolbar>
              <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
                <span aria-live="polite">{counted(messages.length, project.messages.length, 'message')}, {counted(devices.length, project.devices.length, 'device')}.</span>{' '}
                <span id="matrix-keys">In the matrix the arrow keys move from cell to cell, Enter changes the role and Tab goes on to its status.</span>
              </p>
              <MatrixGrid
                ref={grid} groups={groups} devices={devices} selected={param} describedBy="matrix-keys" empty={nothing} cell={cellOf}
                view={JSON.stringify([bus, device, openOnly, withRole, forMessages, forDevices, group])}
              />
            </div>
          ) : (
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
                    <td colSpan={devices.length + 1} className="muted" style={cellPad}>{nothing}</td>
                  </tr>
                )}
                {messages.map((m) => (
                  <tr key={m.id} className={param === m.id ? 'selected' : undefined}>
                    <th scope="row" style={cellPad}>
                      <div><Go to="messages" param={m.id}>{m.name}</Go></div>
                      <div className="mono muted" style={{ fontWeight: 400 }}>{m.id}</div>
                    </th>
                    {devices.map((d) => {
                      const { here, content } = cellOf(m, d);
                      return <td key={d.id} style={here ? { ...cellPad, outline: '2px solid var(--accent)', outlineOffset: -2 } : cellPad}>{content}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </section>

        <aside className="aside" style={{ flexBasis: 280 }}>
          {at && <RouteInspector at={at} notes={notes} headingRef={heading} onSelect={inspect} onClose={close} />}
          {/* Before a list of checks that can be long. */}
          {large && filter}
          <section className="panel" aria-labelledby="routing-checks">
            <h2 id="routing-checks" style={{ marginBottom: 4 }}>Consistency checks</h2>
            <div className="muted" style={{ fontSize: 13, marginBottom: 12 }} aria-live="polite">{summary}</div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }} aria-label="Open checks">
              {shownIssues.map((issue, i) => (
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
            {shownIssues.length < issues.length && <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => setAllIssues(true)}>Show all {issues.length}</button>}
          </section>

          {!large && filter}
        </aside>
      </div>
    </Page>
  );
}
