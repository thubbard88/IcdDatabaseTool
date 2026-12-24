import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { CatalogueToolbar } from '../components/CatalogueControls';
import { EDITING } from '../components/inspector/RouteProperties';
import { openPanel, useOwnRow } from '../components/inspector/rows';
import { BulkRoles, ConfirmRole } from '../components/routing/EditBar';
import { MatrixGrid, MOST_PICKED, type MatrixHandle } from '../components/routing/MatrixGrid';
import { FamilyCell, RoleCell, RoleChoice } from '../components/routing/RoleCell';
import { SourceBar } from '../components/routing/SourceBar';
import { ChipGroup, Page, PageHead, Panel } from '../components/ui';
import { beginMessage } from '../lib/addMessageSession';
import { connectionsOf } from '../lib/connections';
import { membersOf, type Family } from '../lib/instances/families';
import { publishOwn, roleProblems, setRolesAt, stepFor, type Step } from '../lib/instances/roles';
import { evaluateRoute, explainIssue, type RouteEvaluation } from '../lib/interfaces';
import { cellKey, consequences, roleLabel, type RoleCellId } from '../lib/roleEdit';
import { enterPanel, NARROW } from '../lib/panel';
import { openTarget, type Inspected } from '../lib/routeTarget';
import { arrivalAt } from '../lib/routeCause';
import { byLink, cameBack, Go, select as selectRoute } from '../lib/router';
import { rolesOf } from '../lib/lookup';
import { busesOf, carrierBuses, deviceById, list, messageById, plural, realizationsOf, roleOf, routingIssues } from '../lib/routing';
import { arrangeMessages, DEFAULT_MATRIX_VIEW, deviceTexts, findDevices, isLarge, matrixRows, passesFilter, unfiltered, withFamilies, type MatrixEntry, type MatrixView, type MessageGroup } from '../lib/routingMatrix';
import { calledWithSource } from '../lib/sources';
import { useView } from '../lib/useView';
import { useInstances } from '../model/instances';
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

const keyOf = (at: Inspected | undefined) => (at ? cellKey({ messageId: at.messageId, device: at.device ?? '' }) : '');

/** Says what a role just set does and does not do, with the way to the drawing and to the ports. */
function AfterRole({ project: p, messageId, device, name }: { project: Project; messageId: string; device: string; name?: string }) {
  const m = messageById(p, messageId);
  if (!m || !deviceById(p, device)) return null;
  const role = roleOf(p, messageId, device);
  if (!role) return <p className="callout">{device} has no role in {name ?? m.name} now.</p>;
  const buses = carrierBuses(p, messageId, device);
  return (
    <p className={`callout${buses.length ? '' : ' warn'}`}>
      {device} now {role === 'P' ? 'publishes' : 'subscribes to'} {name ?? m.name}.{' '}
      {buses.length ? `${role === 'P' ? 'It can send it' : 'It receives it'} on ${list(buses)}.` : `It is pending: no wiring carries it ${role === 'P' ? 'from' : 'to'} ${device} yet, because a role wires nothing.`}{' '}
      <Go to="topology" param={m.id} target={role === 'P' ? { publisher: device } : { receiver: device }}>Show on Topology</Go>
      {!buses.length && <> · <Go to="devices" param={device}>Wire the ports of {device}</Go></>}
    </p>
  );
}

const counted = (shown: number, all: number, what: string) => (shown === all ? plural(all, what) : `${shown} of ${plural(all, what)}`);

/** There is a row for each message. Those of a definition that several LRUs publish stand under one heading. */
export function Routing({ param, target }: ScreenProps) {
  const { project, opening, source } = useProject();
  const { design, run } = useInstances();
  const [kept, setView] = useView<MatrixView>('routing', DEFAULT_MATRIX_VIEW);
  /** A link starts with a view of its own, as a filter must not hide what it is about. Until it is kept, it is held here. */
  const [fresh, setFresh] = useState<MatrixView | undefined>(() => ((param || target) && !cameBack() ? {
    ...DEFAULT_MATRIX_VIEW,
    bus: param && project.buses.some((b) => b.name === param) ? param : '',
    device: param && project.devices.some((d) => d.id === param) ? param : '',
  } : undefined));
  const view = fresh ?? kept;
  useLayoutEffect(() => {
    if (!fresh) return;
    setView(fresh);
    setFresh(undefined);
  }, [fresh, setView]);
  const set = (change: Partial<MatrixView>) => setView({ ...view, ...change });
  // Always opens in Review: only the switch leads to Edit.
  const [mode, setMode] = useState<Mode>('review');
  const editing = mode === 'edit';
  const members = useMemo(() => membersOf(design), [design]);
  const called = useCallback((m: Message) => calledWithSource(project, m), [project]);
  const recordAt = (c: RoleCellId) => ({ messageId: c.messageId, device: deviceById(project, c.device)?.uid ?? c.device });
  /** The view with nothing in the way of a message, the heading of its definition included. */
  const showing = (v: MatrixView, messageId?: string): MatrixView => ({ ...unfiltered(v), folded: v.folded.filter((id) => id !== members.get(messageId ?? '')?.family.id) });
  // The properties beside the matrix apply nothing in Review either.
  const [told, tellEditing] = useView(EDITING, false);
  useEffect(() => { if (told !== editing) tellEditing(editing); }, [told, editing, tellEditing]);
  const large = isLarge(project);
  const [allIssues, setAllIssues] = useState(false);
  const grid = useRef<MatrixHandle>(null);

  const { at, notes } = useMemo(() => openTarget(project, param, target), [project, param, target]);
  /** The cell chosen here, to tell it from one that the properties led to. */
  const own = useRef<string>(undefined);
  const chosen = (next: Inspected | undefined) => {
    own.current = keyOf(next);
    selectRoute(next && { message: next.messageId, ...(next.device ? { device: next.device } : {}) }, false);
  };
  /** Kept for the way back by the navigation, whose address names no cell. */
  const [lastAt, setLastAt] = useView<Inspected | undefined>('routing/at', undefined);
  useEffect(() => {
    if (at || param || target || cameBack() || !lastAt) return;
    if (!messageById(project, lastAt.messageId) || (lastAt.device && !deviceById(project, lastAt.device))) return;
    chosen(lastAt);
    grid.current!.show(lastAt.messageId, lastAt.device, true);
  }, []);
  useEffect(() => { if (at && keyOf(at) !== keyOf(lastAt)) setLastAt(at); }, [at, lastAt, setLastAt]);

  /** The cell whose roles are offered, and a role that waits for a yes. */
  const [choosing, setChoosing] = useState<RoleCellId>();
  const [asking, setAsking] = useState<{ cell: RoleCellId; role: Role; step?: Exclude<Step, { kind: 'set' }> }>();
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
    if (target && byLink()) {
      // A filter must not hide the cell the link is about.
      setFresh(showing(view, at?.messageId));
      dropEdit();
    }
  }
  /** Puts the focus on a cell, or on the heading of a message. False when it is not in the matrix. */
  const reach = ({ messageId, device }: Inspected) => grid.current!.show(messageId, device, true);
  useOwnRow(() => !!at && reach(at));
  useEffect(() => {
    // A link to a message alone brings it into view.
    if (param && !target) grid.current?.show(param, undefined, false);
    const link = byLink();
    if (!target || (own.current === keyOf(at) && !link)) return;
    if (at && grid.current!.show(at.messageId, at.device, link && at.device !== undefined) && at.device) return;
    if (link) enterPanel();
  }, [param, target]);
  const toCell = useRef(false);
  useEffect(() => {
    if (toCell.current && at) reach(at);
    toCell.current = false;
  }, [view]);
  /** A cell of a message that was just added, to go to once it is there. */
  const added = useRef<RoleCellId>(undefined);
  useEffect(() => {
    if (!added.current || !messageById(project, added.current.messageId)) return;
    reach(added.current);
    added.current = undefined;
  });

  const select = (next: Inspected, pressed: boolean) => {
    dropEdit();
    if (keyOf(at) !== keyOf(next)) chosen(next);
    if (editing && pressed && next.device) setChoosing({ messageId: next.messageId, device: next.device });
    else if (pressed && window.innerWidth < NARROW) openPanel('routing');
  };
  const escape = () => {
    if (choosing || asking || picks.size || tooMany) dropEdit();
    else if (at) { setLastAt(undefined); chosen(undefined); }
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
  const [done, setDone] = useState<{ text: string; holds: (p: Project) => boolean }>();
  const apply = (cell: RoleCellId, role: Role, input?: string) => {
    dropEdit();
    const [why] = run((d) => setRolesAt(d, [recordAt(cell)], role, input)).problems;
    if (why) return setAsking({ cell, role, step: { kind: 'refused', why } });
    setDone(undefined);
    setChanged(cell);
    // What a link said about a role may no longer be so.
    if (notes.length && at) chosen(at);
    grid.current!.show(cell.messageId, cell.device, true);
  };
  const addOwn = (cell: RoleCellId) => {
    dropEdit();
    const { design: next, problems: [why] } = run((d, newId) => publishOwn(d, recordAt(cell), newId));
    if (why) return setAsking({ cell, role: 'P', step: { kind: 'refused', why } });
    const own = { messageId: next.messages.at(-1)!.id, device: cell.device };
    const family = membersOf(next).get(own.messageId)?.family.id;
    if (family && view.folded.includes(family)) set({ folded: view.folded.filter((id) => id !== family) });
    setDone(undefined);
    setChanged(own);
    chosen(own);
    added.current = own;
  };
  const back = (cell: RoleCellId) => {
    setChoosing(undefined);
    setAsking(undefined);
    grid.current!.show(cell.messageId, cell.device, true);
  };
  const choose = (cell: RoleCellId, role: Role) => {
    if (roleOf(project, cell.messageId, cell.device) === role) return back(cell);
    const step = stepFor(design, recordAt(cell), role);
    if (step.kind !== 'set') {
      setChoosing(undefined);
      return setAsking({ cell, role, step });
    }
    if (!consequences(project, cell, role).length) return apply(cell, role);
    setChoosing(undefined);
    setAsking({ cell, role });
  };

  // Typing stays quick: the boxes follow the keys and the matrix catches up. A cleared search counts at once, for links.
  const [lateSearch, lateDevices] = [useDeferredValue(view.search), useDeferredValue(view.deviceSearch)];
  const [forMessages, forDevices] = [view.search && lateSearch, view.deviceSearch && lateDevices];
  const { bus, protocol, subsystem, device, openOnly, withRole, group, transposed, folded } = view;
  const rows = useMemo(() => matrixRows(project), [project]);
  const texts = useMemo(() => deviceTexts(project), [project]);
  const groups = useMemo(
    () => arrangeMessages(rows.filter(({ message: m }) => passesFilter(project, m, { bus, protocol, subsystem }) && (!openOnly || flagged.has(m.id))), forMessages, group),
    [project, rows, bus, protocol, subsystem, openOnly, flagged, forMessages, group],
  );
  const messages = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const arranged = useMemo(() => withFamilies(groups, members, folded), [groups, members, folded]);
  const devices = useMemo(() => {
    const found = findDevices(device ? project.devices.filter((d) => d.id === device) : project.devices, texts, forDevices);
    if (!withRole) return found;
    const used = new Set(messages.flatMap((m) => rolesOf(project, m.id).map(([id]) => id)));
    // A device stays when the role just taken away was its only one.
    return found.filter((d) => used.has(d.id) || d.id === changed?.device);
  }, [project, device, texts, forDevices, withRole, messages, changed]);
  const viewKey = JSON.stringify([bus, protocol, subsystem, device, openOnly, withRole, forMessages, forDevices, group, transposed]);

  const inView = useMemo(() => {
    const [ms, ds] = [new Set(messages.map((m) => m.id)), new Set(devices.map((d) => d.id))];
    return (c: Inspected) => ms.has(c.messageId) && (c.device === undefined || ds.has(c.device));
  }, [messages, devices]);
  const isFolded = (c: Inspected) => folded.includes(members.get(c.messageId)?.family.id ?? '');
  const fold = ({ family, folded: shut }: { family: Family; folded: boolean }) => {
    // What is folded away is not left selected for a change.
    if (!shut) setPicks(new Map([...picks].filter(([, c]) => members.get(c.messageId)?.family.id !== family.id)));
    set({ folded: shut ? folded.filter((id) => id !== family.id) : [...folded, family.id] });
  };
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

  const nameOf = (id: string) => { const m = messageById(project, id); return m ? called(m) : id; };
  const problems = useMemo(() => design && ((cells: RoleCellId[], role: Role) => roleProblems(design, cells.map(recordAt), role)), [design, project]);
  /** How many LRUs a device reads the message of this one from as well. */
  const sourcesAt = (m: Message, device: string) => members.get(m.id)?.family.messages.filter((id) => roleOf(project, id, device) === 'S').length;
  type FamilyEntry = Extract<MatrixEntry, { family: unknown }>;
  const undeliveredIn = (f: FamilyEntry, device?: string) => f.messages.reduce((n, m) => n + connectionsOf(project, m.id).routes.filter((x) => !x.paths.length && (device === undefined || x.receiver === device)).length, 0);
  const familyCell = (f: FamilyEntry, d: Device) => {
    const at = f.messages.map((m) => roleOf(project, m.id, d.id));
    const reads = at.filter((x) => x === 'S').length;
    return <FamilyCell publishes={at.filter((x) => x === 'P').length} reads={reads} undelivered={reads ? undeliveredIn(f, d.id) : 0} />;
  };
  const headline = (f: FamilyEntry) => {
    const lost = undeliveredIn(f);
    return (
      <>
        <div className="secondary" style={{ fontWeight: 400 }}>{counted(f.messages.length, f.family.messages.length, 'source')}</div>
        {lost > 0 && <div className="error" style={{ fontWeight: 400 }}>{lost} not delivered</div>}
      </>
    );
  };
  const cellOf = (m: Message, d: Device, tabIndex: number) => {
    const role = roleOf(project, m.id, d.id);
    const cell = { messageId: m.id, device: d.id };
    if (choosing?.messageId === m.id && choosing.device === d.id) return <RoleChoice message={m} name={called(m)} device={d} role={role} onChoose={(r) => choose(cell, r)} onCancel={(focusBack) => (focusBack ? back(cell) : setChoosing(undefined))} />;
    return <RoleCell message={m} device={d} role={role} buses={role ? carrierBuses(project, m.id, d.id) : []} route={role === 'S' ? routeOf(m.id, d.id) : undefined} tabIndex={tabIndex} compact={large} name={called(m)} sources={role === 'S' ? sourcesAt(m, d.id) : undefined} />;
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
      <div role="status">{done ? done.holds(project) && <p className="callout">{done.text}</p> : changed && <AfterRole project={project} {...changed} name={nameOf(changed.messageId)} />}</div>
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
              <label className="row" style={{ minHeight: 36, fontSize: 13, flexWrap: 'nowrap' }}>
                <input type="checkbox" checked={withRole} onChange={(e) => set({ withRole: e.target.checked })} style={{ flex: 'none', width: 16, height: 16 }} />
                Only devices with a role in these messages
              </label>
            </CatalogueToolbar>
            <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
              <span aria-live="polite">{counted(messages.length, project.messages.length, 'message')}, {counted(devices.length, project.devices.length, 'device')}.</span>
              {at && !inView(at) && (
                <span className="warn"> The filters hide the selected {at.device ? 'cell' : 'message'}. <button type="button" className="sig-link" onClick={() => { toCell.current = true; setView(showing(view, at.messageId)); }}>Show it</button></span>
              )}
              {at && inView(at) && isFolded(at) && (
                <span> The selected {at.device ? 'cell' : 'message'} is in a message that is folded. <button type="button" className="sig-link" onClick={() => { toCell.current = true; setView({ ...view, folded: showing(view, at.messageId).folded }); }}>Show it</button></span>
              )}
            </p>
            <MatrixGrid
              ref={grid} groups={arranged} devices={devices} transposed={transposed} whole={!large} editing={editing} describedBy="matrix-keys" view={viewKey}
              selected={at ?? (param && messageById(project, param) ? { messageId: param } : undefined)} picked={(c) => picks.has(cellKey(c))}
              empty={project.messages.length ? 'No messages match the filter.' : 'No messages yet.'} cell={cellOf} called={called} busesOf={(m) => list(busesOf(realizationsOf(project, m.id))) || 'no bus'} summary={familyCell} headline={headline} onFold={fold} onSelect={select} onPick={pick} onToggle={toggle} onEscape={escape}
            />
            {tooMany > 0 && <p className="callout warn" role="status" style={{ marginTop: 10 }}>That would select {tooMany} cells. At most {MOST_PICKED} can be changed at once, so nothing is selected. Narrow the matrix with the filters.</p>}
            {asking?.step && <SourceBar key={cellKey(asking.cell)} step={asking.step} device={asking.cell.device} messageId={asking.cell.messageId} message={messageById(project, asking.cell.messageId)?.name ?? asking.cell.messageId} label={nameOf(asking.cell.messageId)} whyNot={(i) => arrivalAt(project, asking.cell.messageId, asking.cell.device, i).why} onInput={(input) => apply(asking.cell, asking.role, input)} onOwn={() => addOwn(asking.cell)} onCancel={() => back(asking.cell)} />}
            {asking && !asking.step && <ConfirmRole project={project} name={nameOf(asking.cell.messageId)} cell={asking.cell} role={asking.role} onApply={() => apply(asking.cell, asking.role)} onCancel={() => back(asking.cell)} />}
            {picks.size > 0 && (
              <BulkRoles
                project={project} cells={picked.shown} hidden={picked.hidden} withHidden={withHidden?.view === viewKey && withHidden.picks === picks}
                onWithHidden={(on) => setWithHidden(on ? { view: viewKey, picks } : undefined)} onCancel={() => { dropEdit(); if (at) reach(at); }}
                problems={problems} nameOf={(x) => nameOf(x.messageId)}
                onApply={(change, role) => {
                  dropEdit();
                  setChanged(undefined);
                  const cells = change.rows.filter((x) => !x.why);
                  const [why] = run((d) => setRolesAt(d, cells.map(recordAt), role)).problems;
                  if (why) return setAsking({ cell: cells[0], role, step: { kind: 'refused', why } });
                  setDone({ holds: (p) => cells.every((c) => roleOf(p, c.messageId, c.device) === role), text: `${role ? `Set ${plural(change.changed, 'cell')} to ${roleLabel(role)}` : `Removed ${plural(change.changed, 'role')}`}.${change.pending ? ` ${change.pending} pending until wiring carries the message.` : ''}${change.refused ? ` ${change.refused} refused and left as they were.` : ''} Undo takes it back as one step.` });
                  if (at) reach(at);
                }}
              />
            )}
          </div>
        </section>

        <aside className="aside" style={{ flexBasis: 280 }}>
          <Panel title="Filter">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
              {choice('Bus or link', 'bus', 'All buses', project.buses.map((b) => ({ value: b.name })))}
              {choice('Protocol', 'protocol', 'All protocols', protocols.map((value) => ({ value })))}
              {choice('Subsystem', 'subsystem', 'All subsystems', project.subsystems.map((x) => ({ value: x.id, label: x.name })))}
              {choice('Device', 'device', 'All devices', project.devices.map((d) => ({ value: d.id })))}
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32 }}>
                <input type="checkbox" checked={openOnly} onChange={(e) => set({ openOnly: e.target.checked })} style={{ flex: 'none', width: 16, height: 16 }} />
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
                      {nameOf(issue.messageId)}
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
