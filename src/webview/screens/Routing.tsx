import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { CatalogueToolbar } from '../components/CatalogueControls';
import { RouteInspector, type Inspected } from '../components/interfaces/RouteInspector';
import { BulkRoles, ConfirmRole } from '../components/routing/EditBar';
import { MatrixGrid, MOST_PICKED, type MatrixHandle } from '../components/routing/MatrixGrid';
import { RoleCell, RoleChoice } from '../components/routing/RoleCell';
import { ChipGroup, Page, PageHead, Panel } from '../components/ui';
import { beginMessage } from '../lib/addMessageSession';
import { evaluateRoute, explainIssue, type RouteEvaluation } from '../lib/interfaces';
import { cellKey, consequences, roleLabel, setRole, type RoleCellId } from '../lib/roleEdit';
import { Go, type Target } from '../lib/router';
import { carrierBuses, deviceById, list, messageById, plural, publishersOf, roleOf, routingIssues } from '../lib/routing';
import { arrangeMessages, DEFAULT_MATRIX_VIEW, deviceTexts, findDevices, isLarge, matrixRows, passesFilter, unfiltered, type MatrixView, type MessageGroup } from '../lib/routingMatrix';
import { useProject } from '../model/store';
import type { Device, Message, Project, Role } from '../model/types';

const LEDE =
  'Each message with each device: who publishes, who subscribes, and on which bus. Under a subscription is whether hardware and wiring deliver it. ' +
  'Select a cell to see its route. Nothing changes in Review. Under Edit you choose None, Publish or Subscribe. ' +
  'A role never wires anything: it is pending, with a dashed border, until wiring carries the message. Topology shows what is still to be wired.';

type Mode = 'review' | 'edit';
const MODES: { value: Mode; label: string }[] = [{ value: 'review', label: 'Review' }, { value: 'edit', label: 'Edit' }];
const GROUPS: { value: MessageGroup; label: string }[] = [{ value: 'none', label: 'No grouping' }, { value: 'subsystem', label: 'Subsystem' }];
/** Checks listed before the rest is asked for. */
const FIRST = 20;

/** What was on screen when it was last left, so that a visit to Topology loses nothing. It belongs to one opening of a project. */
let last: { opening: object; view: MatrixView; at?: Inspected } | undefined;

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
      {buses.length ? `${role === 'P' ? 'It can send it' : 'It receives it'} on ${list(buses)}.` : `It is pending: no wiring carries it ${role === 'P' ? 'from' : 'to'} ${device} yet, because a role wires nothing.`}{' '}
      <Go to="topology" param={m.id} target={role === 'P' ? { publisher: device } : { receiver: device }}>Show on Topology</Go>
      {!buses.length && <> · <Go to="devices" param={device}>Wire the ports of {device}</Go></>}
    </p>
  );
}

const counted = (shown: number, all: number, what: string) => (shown === all ? plural(all, what) : `${shown} of ${plural(all, what)}`);

export function Routing({ param, target }: ScreenProps) {
  const { project, update, opening, source } = useProject();
  const [kept] = useState(() => (!param && !target && last?.opening === opening ? last : undefined));
  const [view, setView] = useState<MatrixView>(() => kept?.view ?? {
    ...DEFAULT_MATRIX_VIEW,
    bus: param && project.buses.some((b) => b.name === param) ? param : '',
    device: param && project.devices.some((d) => d.id === param) ? param : '',
  });
  const set = (change: Partial<MatrixView>) => setView((v) => ({ ...v, ...change }));
  // Always opens in Review: only the switch leads to Edit.
  const [mode, setMode] = useState<Mode>('review');
  const editing = mode === 'edit';
  const large = isLarge(project);
  const [allIssues, setAllIssues] = useState(false);
  const grid = useRef<MatrixHandle>(null);

  const [opened, setOpened] = useState<{ at?: Inspected; notes: string[] }>(() => {
    const at = kept?.at;
    if (at) return messageById(project, at.messageId) && (!at.device || deviceById(project, at.device)) ? { at, notes: [] } : { notes: [] };
    return openTarget(project, param, target);
  });
  const { at, notes } = opened;
  const heading = useRef<HTMLHeadingElement>(null);
  /** Where the focus goes once the cell or the inspector has been drawn. */
  const focus = useRef<'cell' | 'inspector' | undefined>(opened.at ? 'cell' : undefined);
  useEffect(() => { last = { opening, view, at }; }, [opening, view, at]);

  /** The cell whose roles are offered, and a role that waits for a yes. */
  const [choosing, setChoosing] = useState<RoleCellId>();
  const [asking, setAsking] = useState<{ cell: RoleCellId; role: Role }>();
  /** Cells selected for one change, by ID, so that filters and turning the matrix do not lose them. */
  const [picks, setPicks] = useState<ReadonlyMap<string, RoleCellId>>(new Map());
  const [tooMany, setTooMany] = useState(0);
  const dropEdit = () => {
    setChoosing(undefined);
    setAsking(undefined);
    setPicks(new Map());
    setTooMany(0);
  };

  const [followed, setFollowed] = useState({ param, target });
  if (followed.param !== param || followed.target !== target) {
    setFollowed({ param, target });
    if (target) {
      // A filter must not hide the cell the link is about.
      setView(unfiltered(view));
      setOpened(openTarget(project, param, target));
      dropEdit();
    }
  }
  useEffect(() => {
    if (target) focus.current = 'cell';
  }, [param, target]);
  // A link to a message alone brings it into view.
  useEffect(() => {
    if (param && !target) grid.current?.show(param, undefined, false);
  }, [param, target]);
  /** Puts the focus on a cell. False when it is not in the matrix. */
  const reach = ({ messageId, device }: Inspected) => grid.current!.show(messageId, device, device !== undefined) && device !== undefined;
  useEffect(() => {
    if (!focus.current) return;
    if (focus.current === 'inspector' || !at || !reach(at)) heading.current?.focus();
    focus.current = undefined;
  }, [opened, at]);

  const select = (next: Inspected, pressed: boolean) => {
    dropEdit();
    if (at?.messageId !== next.messageId || at.device !== next.device) setOpened({ at: next, notes: [] });
    if (editing && pressed && next.device) setChoosing({ messageId: next.messageId, device: next.device });
  };
  const inspect = (next: Inspected) => {
    focus.current = 'inspector';
    setOpened({ at: next, notes: [] });
    grid.current!.show(next.messageId, next.device, false);
  };
  const close = () => {
    if (at) reach(at);
    setOpened({ notes: [] });
  };

  /** How a subscription fares, worked out when its cell is first drawn. */
  const routeOf = useMemo(() => {
    const known = new Map<string, RouteEvaluation>();
    return (messageId: string, device: string) => {
      const key = cellKey({ messageId, device });
      const route = known.get(key) ?? evaluateRoute(project, messageId, device);
      known.set(key, route);
      return route;
    };
  }, [project]);
  const issues = useMemo(() => routingIssues(project).map((i) => explainIssue(project, i)), [project]);
  const flagged = useMemo(() => new Set(issues.map((i) => i.messageId)), [issues]);

  /** The role set last, for as long as this screen is open: what it leads to is worked out from the project as it is now. */
  const [changed, setChanged] = useState<RoleCellId>();
  /** What a change of several roles did, for as long as the project is the one it made. */
  const [done, setDone] = useState<{ text: string; roles: Project['roles'] }>();
  const apply = (cell: RoleCellId, role: Role) => {
    dropEdit();
    setDone(undefined);
    setChanged(cell);
    // What a link said about a role may no longer be so.
    if (notes.length) setOpened({ at, notes: [] });
    update((p) => setRole(p, cell, role));
    grid.current!.show(cell.messageId, cell.device, true);
  };
  const back = (cell: RoleCellId) => {
    setChoosing(undefined);
    setAsking(undefined);
    grid.current!.show(cell.messageId, cell.device, true);
  };
  const choose = (cell: RoleCellId, role: Role) => {
    if (roleOf(project, cell.messageId, cell.device) === role) return back(cell);
    if (!consequences(project, cell, role).length) return apply(cell, role);
    setChoosing(undefined);
    setAsking({ cell, role });
  };

  // Typing stays quick: the boxes follow the keys and the matrix catches up. A cleared search counts at once, for links.
  const [lateSearch, lateDevices] = [useDeferredValue(view.search), useDeferredValue(view.deviceSearch)];
  const [forMessages, forDevices] = [view.search && lateSearch, view.deviceSearch && lateDevices];
  const { bus, protocol, subsystem, device, openOnly, withRole, group, transposed } = view;
  const rows = useMemo(() => matrixRows(project), [project]);
  const texts = useMemo(() => deviceTexts(project), [project]);
  const groups = useMemo(
    () => arrangeMessages(rows.filter(({ message: m }) => passesFilter(project, m, { bus, protocol, subsystem }) && (!openOnly || flagged.has(m.id))), forMessages, group),
    [project, rows, bus, protocol, subsystem, openOnly, flagged, forMessages, group],
  );
  const messages = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const devices = useMemo(() => {
    const found = findDevices(device ? project.devices.filter((d) => d.id === device) : project.devices, texts, forDevices);
    if (!withRole) return found;
    const used = new Set(messages.flatMap((m) => Object.entries(project.roles[m.id] ?? {}).flatMap(([id, role]) => (role ? [id] : []))));
    // A device stays when the role just taken away was its only one.
    return found.filter((d) => used.has(d.id) || d.id === changed?.device);
  }, [project, device, texts, forDevices, withRole, messages, changed]);
  const viewKey = JSON.stringify([bus, protocol, subsystem, device, openOnly, withRole, forMessages, forDevices, group, transposed]);

  const inView = useMemo(() => {
    const [ms, ds] = [new Set(messages.map((m) => m.id)), new Set(devices.map((d) => d.id))];
    return (c: Inspected) => ms.has(c.messageId) && (c.device === undefined || ds.has(c.device));
  }, [messages, devices]);
  const picked = useMemo(() => {
    const all = [...picks.values()];
    return { shown: all.filter(inView), hidden: all.filter((c) => !inView(c)) };
  }, [picks, inView]);
  /** The filters and selection for which hidden cells were asked for. Any other starts without them again. */
  const [withHidden, setWithHidden] = useState<{ view: string; picks: unknown }>();

  const pick = (cells: RoleCellId[] | number) => {
    dropEdit();
    if (typeof cells === 'number') setTooMany(cells);
    else setPicks(new Map(cells.map((c) => [cellKey(c), c])));
  };
  const toggle = (c: RoleCellId) => {
    // The first cell added joins the one that is selected.
    const next = new Map(picks.size === 0 && at?.device ? [[cellKey({ messageId: at.messageId, device: at.device }), { messageId: at.messageId, device: at.device }]] : picks);
    if (picks.size && next.has(cellKey(c))) next.delete(cellKey(c));
    else next.set(cellKey(c), c);
    dropEdit();
    if (next.size <= MOST_PICKED) setPicks(next);
    else setTooMany(next.size);
  };

  const cellOf = (m: Message, d: Device, tabIndex: number) => {
    const role = roleOf(project, m.id, d.id);
    const cell = { messageId: m.id, device: d.id };
    if (choosing?.messageId === m.id && choosing.device === d.id) return <RoleChoice message={m} device={d} role={role} onChoose={(r) => choose(cell, r)} onCancel={(focusBack) => (focusBack ? back(cell) : setChoosing(undefined))} />;
    return <RoleCell message={m} device={d} role={role} buses={role ? carrierBuses(project, m.id, d.id) : []} route={role === 'S' ? routeOf(m.id, d.id) : undefined} tabIndex={tabIndex} compact={large} />;
  };
  const shownIssues = large && !allIssues ? issues.slice(0, FIRST) : issues;
  const protocols = [...new Set(project.buses.map((b) => b.protocol))];

  const summary =
    project.messages.length === 0
      ? 'No messages to check yet.'
    : issues.length === 0
      ? 'All messages have one publisher and at least one subscriber.'
      : issues.length === 1
        ? '1 open check'
        : `${issues.length} open checks`;

  const choice = (label: string, key: 'bus' | 'protocol' | 'subsystem' | 'device', every: string, options: { value: string; label?: string }[]) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span className="muted">{label}</span>
      <select value={view[key]} onChange={(e) => set({ [key]: e.target.value })} style={{ padding: 8 }}>
        <option value="">{every}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label ?? o.value}</option>)}
      </select>
    </label>
  );

  return (
    <Page>
      <PageHead title="Publish / subscribe matrix" lede={LEDE}>
        <button type="button" className="btn primary" title="Its signals, its route and its frames, step by step" onClick={() => beginMessage(project, { opening, folder: source.folder }, { screen: 'routing' }, at?.device ? { publisher: at.device } : undefined)}>{at?.device ? `Add message from ${at.device}` : 'Add message'}</button>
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
          <div className="row">
            <span className="mono" style={{ padding: '1px 8px', borderRadius: 3, border: '1px dashed var(--warn)', color: 'var(--warn)' }}>SUB</span>
            pending
          </div>
        </div>
      </PageHead>

      {target?.finding && <p style={{ fontSize: 13 }}><Go to="checks" target={{ finding: target.finding }}>Back to the finding</Go></p>}
      <div role="status">{done ? done.roles === project.roles && <p className="callout">{done.text}</p> : changed && <AfterRole project={project} {...changed} />}</div>
      {!at && notes.map((n) => <p key={n} className="callout warn" role="status">{n}</p>)}

      <div className="cols">
        <section className="panel main" style={{ padding: '12px 18px 14px' }}>
          <div>
            <div className="row" style={{ marginBottom: 12, fontSize: 13 }}>
              <ChipGroup label="Mode" options={MODES} value={mode} onChange={(m) => { dropEdit(); setMode(m); }} />
              <span id="matrix-keys" className={editing ? 'warn' : 'muted'}>
                {editing
                  ? 'Press a cell to choose its role, Escape to leave it. Shift with a click or the arrow keys, and Ctrl or Cmd with a click or Space, select several cells.'
                  : 'Nothing can be changed here. Press a cell, or move with the arrow keys, to see its route.'}
              </span>
            </div>
            <CatalogueToolbar
              label="Search messages" search={view.search} placeholder="Name, ID, subsystem, signal, bus or device" onSearch={(search) => set({ search })}
              groups={GROUPS} group={group} onGroup={(g) => set({ group: g })}
            >
              <label className="field" style={{ flex: '1 1 220px' }}>
                <span>Search devices</span>
                <input type="search" value={view.deviceSearch} placeholder="Name, title, type, bus or message" onChange={(e) => set({ deviceSearch: e.target.value })} />
              </label>
              <button type="button" className="btn" aria-pressed={transposed} onClick={() => set({ transposed: !transposed })}>Devices as rows</button>
              <label className="row" style={{ minHeight: 36, fontSize: 13 }}>
                <input type="checkbox" checked={withRole} onChange={(e) => set({ withRole: e.target.checked })} style={{ width: 16, height: 16 }} />
                Only devices with a role in these messages
              </label>
            </CatalogueToolbar>
            <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
              <span aria-live="polite">{counted(messages.length, project.messages.length, 'message')}, {counted(devices.length, project.devices.length, 'device')}.</span>
              {at && !inView(at) && (
                <span className="warn"> The filters hide the selected {at.device ? 'cell' : 'message'}. <button type="button" className="sig-link" onClick={() => { focus.current = 'cell'; setView(unfiltered(view)); setOpened({ at, notes }); }}>Show it</button></span>
              )}
            </p>
            <MatrixGrid
              ref={grid} groups={groups} devices={devices} transposed={transposed} whole={!large} editing={editing} describedBy="matrix-keys" view={viewKey}
              selected={at ?? (param && messageById(project, param) ? { messageId: param } : undefined)} picked={(c) => picks.has(cellKey(c))}
              empty={project.messages.length ? 'No messages match the filter.' : 'No messages yet.'} cell={cellOf} onSelect={select} onPick={pick} onToggle={toggle} onEscape={dropEdit}
            />
            {tooMany > 0 && <p className="callout warn" role="status" style={{ marginTop: 10 }}>That would select {tooMany} cells. At most {MOST_PICKED} can be changed at once, so nothing is selected. Narrow the matrix with the filters.</p>}
            {asking && <ConfirmRole project={project} cell={asking.cell} role={asking.role} onApply={() => apply(asking.cell, asking.role)} onCancel={() => back(asking.cell)} />}
            {picks.size > 0 && (
              <BulkRoles
                project={project} cells={picked.shown} hidden={picked.hidden} withHidden={withHidden?.view === viewKey && withHidden.picks === picks}
                onWithHidden={(on) => setWithHidden(on ? { view: viewKey, picks } : undefined)} onCancel={() => { dropEdit(); if (at) reach(at); }}
                onApply={(change, role) => {
                  dropEdit();
                  setChanged(undefined);
                  update(() => change.project);
                  setDone({ roles: change.project.roles, text: `${role ? `Set ${plural(change.changed, 'cell')} to ${roleLabel(role)}` : `Removed ${plural(change.changed, 'role')}`}.${change.pending ? ` ${change.pending} pending until wiring carries the message.` : ''}${change.refused ? ` ${change.refused} refused and left as they were.` : ''} Undo takes it back as one step.` });
                  if (at) reach(at);
                }}
              />
            )}
          </div>
        </section>

        <aside className="aside" style={{ flexBasis: 280 }}>
          {at && <RouteInspector at={at} notes={notes} editable={editing} headingRef={heading} onSelect={inspect} onClose={close} />}
          {/* Before a list of checks that can be long. */}
          <Panel title="Filter">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
              {choice('Bus or link', 'bus', 'All buses', project.buses.map((b) => ({ value: b.name })))}
              {choice('Protocol', 'protocol', 'All protocols', protocols.map((value) => ({ value })))}
              {choice('Subsystem', 'subsystem', 'All subsystems', project.subsystems.map((x) => ({ value: x.id, label: x.name })))}
              {choice('Device', 'device', 'All devices', project.devices.map((d) => ({ value: d.id })))}
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <input type="checkbox" checked={openOnly} onChange={(e) => set({ openOnly: e.target.checked })} style={{ width: 16, height: 16 }} />
                Only messages with open checks
              </label>
            </div>
          </Panel>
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
        </aside>
      </div>
    </Page>
  );
}
