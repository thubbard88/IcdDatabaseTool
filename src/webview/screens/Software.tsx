import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { BindingInspector } from '../components/bindings/BindingInspector';
import { BindingsGrid, type At } from '../components/bindings/BindingsGrid';
import { asideNames, SetAside } from '../components/bindings/SetAside';
import { AssignAll, WaitingNames, type ActOnNames } from '../components/bindings/WaitingNames';
import { Drafts } from '../components/bindings/DraftInput';
import { boxOf, useDrafts } from '../components/bindings/useDrafts';
import { CheckList } from '../components/bindings/CheckList';
import { CsvPreview } from '../components/bindings/CsvPreview';
import { FillBindings } from '../components/bindings/FillBindings';
import { ConnectionPreview } from '../components/bindings/ConnectionPreview';
import { ExportPlan } from '../components/bindings/ExportPlan';
import { ResultLine } from '../components/bindings/ResultLine';
import { ConfigurationPicker } from '../components/bindings/ConfigurationPicker';
import { KeyPicker, type Asked } from '../components/bindings/KeyPicker';
import { TargetBar } from '../components/bindings/TargetBar';
import '../components/bindings/bindings.css';
import { useConfiguration } from '../components/bindings/useConfiguration';
import { namesChanged, useSaid } from '../components/bindings/useSaid';
import { FindName } from '../components/FindName';
import { Hint } from '../components/Hint';
import { UntilChecked } from '../components/UntilChecked';
import { useArrival, focusHere } from '../components/useArrival';
import { ChipGroup, Page, PageHead, Panel, PickOne } from '../components/ui';
import { cellsOf, isOf, runOf, type Cell } from '../lib/bindings/cells';
import { columnMarks } from '../lib/bindings/configurations';
import { columnsOf, FLIGHT_SOFTWARE, NO_PATH, SIMULATION, type Column } from '../lib/bindings/columns';
import { valueOf } from '../lib/bindings/bound';
import { leadOf } from '../lib/bindings/findings';
import { setAside } from '../lib/bindings/follow';
import { enterCell } from '../lib/bindings/quickEntry';
import type { Diagnostic } from '../lib/bindings/resolve';
import { resolvedFor } from '../lib/bindings/resolved';
import { discreteRows } from '../lib/bindings/discretes';
import { isDiscrete, isNoPath, pathRows, rowKeyOf, subjectOf, type GridRow, type PathRow } from '../lib/bindings/rows';
import { targetOf, waitingNames } from '../lib/bindings/waiting';
import { HINTS } from '../lib/hints';
import { useNarrow } from '../lib/panel';
import { cameBack, Go, navigate, showRecord, useRoute, type Route } from '../lib/router';
import { list, plural } from '../lib/routing';
import { saveFile } from '../lib/saveFile';
import { bindingsToCsv } from '../lib/bindings/csv';
import { givenSource, openVariables, sourceOf, type OpenVariable } from '../lib/sources';
import { useView } from '../lib/useView';
import { useProject } from '../model/store';
import type { Message } from '../model/types';
import { Editing } from '../components/readOnly/Editing';

/** Signal bindings (docs/design/signal-bindings.md, section 11). Its address is still "software", so that links arrive. */

const ROLES = ['All', 'Sends', 'Receives'] as const;
interface Filter {
  role: (typeof ROLES)[number];
  unbound: boolean;
  /** By name. Empty for every bus. */
  bus: string;
  /** Only signals with a name that is not assigned to a path. */
  open: boolean;
}
const ALL: Filter = { role: 'All', unbound: false, bus: '', open: false };

/** "6 paths of 4 signals", and how many have none. */
function countOf(all: GridRow[]): string {
  const rows = all.filter((r): r is PathRow => !isDiscrete(r));
  const discretes = all.length > rows.length ? plural(all.length - rows.length, 'discrete') : '';
  const [paths, none] = [rows.filter((r) => !isNoPath(r)), rows.filter(isNoPath)];
  if (none.length && !paths.length) return [`${plural(none.length, 'signal')} without a path yet`, discretes].filter(Boolean).join(', ');
  return [rows.length ? `${plural(paths.length, 'path')} of ${plural(new Set(paths.map((r) => r.value)).size, 'signal')}` : '', none.length ? `${none.length} without a path yet` : '', discretes].filter(Boolean).join(', ');
}
/** Without groups, as they are on the wire: by bus, frame and port. Those without a path come last. */
const byPath = (a: GridRow, b: GridRow) => {
  const at = (r: GridRow) => (isDiscrete(r) ? [r.link, r.discrete.id, r.where] : r.path ? [r.path.bus, r.path.frameId, r.where] : ['\uffff', '', '']);
  const [x, y] = [at(a), at(b)];
  return x.map((v, i) => v.localeCompare(y[i], undefined, { numeric: true })).find((n) => n) ?? 0;
};

export function Software({ param, target }: ScreenProps) {
  const files = useArrival<HTMLDivElement>(target, target?.show === 'files');
  const statusAt = useRef<HTMLSpanElement>(null);
  const { project, update } = useProject();
  // A link to a variable that waits, and not to one that is set aside.
  const open = useArrival<HTMLDivElement>(target, target?.show === 'lost' && !asideNames(project).length);
  // The address is a device, or "device~signal" to arrive at one signal's row. `target` names the message where the LRU has the signal from several sources.
  const [paramDevice, focusSignal] = (param ?? '').split('~');
  // Without one in the address, the LRU that was looked at, so that coming back from Routing shows it again.
  const [lastDevice, keepDevice] = useView<string>('software/device', '');
  const [picked, setDevice] = useState(paramDevice || (project.devices.some((d) => d.id === lastDevice) ? lastDevice : ''));
  const [lastParam, setLastParam] = useState(paramDevice);
  if (paramDevice !== lastParam) {
    setLastParam(paramDevice);
    if (paramDevice) setDevice(paramDevice);
  }
  const [filter, setFilter] = useView<Filter>('software/filter', ALL);
  const [grouped, setGrouped] = useView<boolean>('software/grouped', true);
  const [search, setSearch] = useView('software/find', '');
  /** The column that a hit of the search is in, which its link does not say. */
  const found = useRef<string>(undefined);
  const [chosen, setChosen] = useView<At | undefined>('software/cell', undefined);
  /** The row last edited, which stays listed although it is not unbound any more. */
  const [kept, setKept] = useState<string>();
  const pickDevice = (id: string) => { setDevice(id); setKept(undefined); showRecord(id); };
  const known = project.devices.some((d) => d.id === picked);
  // Without a choice the first device is shown. One that was asked for and is not there is reported instead.
  const device = known ? picked : picked ? '' : project.devices[0]?.id ?? '';
  useEffect(() => { if (device && device !== lastDevice) keepDevice(device); }, [device, lastDevice, keepDevice]);

  const rows = useMemo((): GridRow[] => [...pathRows(project, device), ...discreteRows(project, device)], [project, device]);
  const busOf = (r: GridRow) => (isDiscrete(r) ? r.link : r.path?.bus);
  const waiting = useMemo(() => waitingNames(project), [project]);
  /** The names that wait, by the signal they are for. */
  const waitingAt = useMemo(() => new Map(rows.map((r) => [r.value, waiting.filter((x) => x.value === r.value)])), [rows, waiting]);
  const all = useMemo(() => columnsOf(project), [project]);
  /** Columns that are hidden. It is how the page is looked at, and no part of the project. */
  const [hidden, setHidden] = useView<string[]>('software/hidden', []);
  const columns = useMemo(
    () => all.filter((c) => !hidden.includes(c.key) && (c.shown(project) || (c.key === SIMULATION.key && chosen?.col === c.key))),
    [all, hidden, project, chosen?.col],
  );
  const [configuration] = useConfiguration();
  const lru = project.devices.find((d) => d.id === device);
  // Worked out once for each version of the project and configuration, not at each key.
  const resolved = configuration && project.integrationNewer === undefined ? resolvedFor(project, configuration.id) : undefined;
  const run = useMemo(() => resolved && runOf(resolved, lru?.uid ?? device), [resolved, lru, device]);
  const cells = useMemo(() => cellsOf(project, device, rows, all, run), [project, device, rows, all, run]);
  const cellOf = (row: GridRow, column: Column): Cell => cells.get(row.key)![all.indexOf(column)];
  const unbound = (row: GridRow) => all.some((c) => cellOf(row, c).state === 'needed');
  const matching = rows.filter((r) => (filter.role === 'All' || r.role === filter.role) && (!filter.bus || busOf(r) === filter.bus)
    && ((!filter.unbound || unbound(r)) && (!filter.open || waitingAt.get(r.value)!.length > 0) || r.key === kept));
  const listed = grouped ? matching : [...matching].sort(byPath);
  const buses = [...new Set(rows.flatMap((r) => busOf(r) ?? []))];

  const narrow = useNarrow();
  const [drawer, setDrawer] = useState(false);
  const [status, setStatus] = useSaid();
  /** Where an entry was bound for another column than the one it was typed in. */
  const [bound, setBound] = useSaid();
  /** Why the last entry was not taken, in the row that it was for. It stays over a visit to Routing. */
  const [refused, setRefused] = useView<{ row: string; text: string; message?: string } | undefined>('software/refused', undefined);
  const drafts = useDrafts();
  const [toScroll, setToScroll] = useState<At>();
  const fileRef = useRef<HTMLInputElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const cellNode = (at: At) => page.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(at.row)}"] [data-col="${at.col}"]`);

  // A link to a row is followed once: coming back keeps the cell that was chosen since.
  const route = useRoute();
  const [arrived, setArrived] = useView<Route | undefined>('software/arrived', undefined);
  const [toShow, setToShow] = useState<At>();
  const [editing, setEditing] = useState(false);
  const [targets, setTargets] = useState<'manage' | 'add'>();
  const [step, setStep] = useView<number>('software/step', 0);
  const [checking, setChecking] = useView<boolean>('software/check', false);
  const checkList = useRef<HTMLDivElement>(null);
  const showList = () => {
    setChecking(true);
    requestAnimationFrame(() => { checkList.current?.scrollIntoView?.({ block: 'nearest' }); checkList.current?.focus(); });
  };
  useEffect(() => {
    if (!focusSignal || device !== paramDevice || arrived === route) return;
    const own = rows.filter((r) => subjectOf(r).id === focusSignal);
    const row = own.find((r) => r.path && r.path.frameId === target?.frame && (target?.port === undefined || r.path.port === target.port)) ?? own.find((r) => r.messages.some((m) => m.id === target?.message)) ?? own[0];
    if (!row) return;
    const at = { row: row.key, col: found.current ?? FLIGHT_SOFTWARE.key };
    found.current = undefined;
    setArrived(route);
    setFilter(ALL);
    setHidden(hidden.filter((x) => x !== at.col));
    setChosen(at);
    setToShow(at);
  }, [route, device, paramDevice, focusSignal, target, rows, arrived, setArrived, setFilter, setChosen, hidden, setHidden]);
  useEffect(() => {
    if (!toShow) return;
    const el = cellNode(toShow);
    el?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    return focusHere(el);
  }, [toShow]);
  // Back from Routing: to the cell, where nothing else on the page had the focus than the link of the refusal.
  useEffect(() => {
    if (!cameBack() || !chosen) return;
    const frame = requestAnimationFrame(() => { if (document.activeElement === document.body || document.activeElement?.closest('.bd-no')) cellNode(chosen)?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, []);

  const commit = (row: GridRow, column: Column, field: string, value: string) => {
    const why = column.write(project, row, field, value).refused;
    // The page never refuses without a word.
    setRefused(why === undefined ? undefined : { row: row.key, text: `${value} was not taken. ${why}` });
    if (why !== undefined) return;
    update((p) => column.write(p, row, field, value).project ?? p);
    setKept(row.key);
    setStatus('');
    setBound('');
  };
  const noPath = (row: PathRow) => setRefused({ row: row.key, text: NO_PATH, message: row.messages[0].id });
  const refusalOf = (row: GridRow, column: Column, field: string, value: string) => column.write(project, row, field, value).refused;

  /** An entry in a cell that begins with a key no target has, until a target is chosen. */
  const [asked, setAsked] = useState<Asked>();
  const enter = (row: GridRow, column: Column, text: string) => {
    const entry = enterCell(project, all, row, column, text);
    if (entry.unknown !== undefined) {
      setAsked({ row, column, text, prefix: entry.unknown, path: entry.path });
      return;
    }
    setAsked(undefined);
    if (!entry.column) return;
    if (entry.refused !== undefined) return setRefused({ row: row.key, text: `${text} was not taken. ${entry.refused}` });
    commit(row, entry.column, entry.column.fields[0].key, entry.path);
    if (entry.column !== column) boundElsewhere(row, entry.column, entry.path);
  };
  const boundElsewhere = (row: GridRow, column: Column, path: string) => {
    const field = column.fields[0].key;
    setBound(`Bound for ${column.name}: ${path}.`, (p) => column.read(p, row, field) === path);
    setHidden(hidden.filter((x) => x !== column.key));
    setToScroll({ row: row.key, col: column.key });
  };
  // After the focus is back in the cell that was typed in, which scrolls too.
  useEffect(() => {
    if (!toScroll) return;
    const frame = requestAnimationFrame(() => cellNode(toScroll)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [toScroll]);
  const answered = (to?: { column: Column; path: string }) => {
    if (!asked) return;
    setAsked(undefined);
    if (to) {
      commit(asked.row, to.column, to.column.fields[0].key, to.path);
      if (to.column !== asked.column) boundElsewhere(asked.row, to.column, to.path);
    }
    cellNode({ row: asked.row.key, col: asked.column.key })?.focus();
  };

  /** To where what was found is mended. */
  const resolveIt = (d: Diagnostic) => {
    const where = leadOf(project, d);
    if (where === 'configuration') return setEditing(true);
    if (where === 'target') return setTargets('manage');
    /** To a cell of any LRU, whatever is filtered or hidden now. */
    const toCell = (name: string, row: string, column: Column) => {
      if (name !== device) pickDevice(name);
      setFilter(ALL);
      setHidden(hidden.filter((x) => x !== column.key));
      setChosen({ row, col: column.key });
      setToShow({ row, col: column.key });
    };
    if (where === 'aside') {
      const el = page.current?.querySelector<HTMLElement>('[role="region"][aria-label="Set aside"]');
      el?.scrollIntoView?.({ block: 'nearest' });
      return el?.focus();
    }
    // A binding of this target that waits for the signal that took its signal's place keeps unit and conversion: there first.
    const replaced = d.code === 'unbound' && setAside(project).find((x) => x.reason === 'replaced' && x.binding.device === d.lru
      && x.binding.target === d.target && x.to.some((v) => v.signalId === d.signal && v.subscriptionId === d.subscription));
    if (replaced) {
      const el = page.current?.querySelector<HTMLElement>(`[data-binding="${replaced.binding.id}"]`);
      el?.scrollIntoView?.({ block: 'center' });
      return el?.querySelector('button')?.focus();
    }
    const of = project.devices.find((x) => (x.uid ?? x.id) === d.lru);
    if (d.discrete !== undefined) {
      const row = of && discreteRows(project, of.id).find((r) => r.discrete.id === d.discrete);
      return where === 'cell' && row ? toCell(of.id, row.key, all.find((c) => c.target === d.target) ?? FLIGHT_SOFTWARE) : navigate('discretes', d.discrete);
    }
    // Of several paths that it can be about, the one that has something wrong.
    const about = of ? pathRows(project, of.id).filter((r) => {
      const v = valueOf(project, r);
      return v.signalId === d.signal && v.subscriptionId === d.subscription && isOf(d, r);
    }) : [];
    const at = about.find((r) => of!.id === device && all.some((c) => c.target === d.target && ['needed', 'problem'].includes(cellOf(r, c).state))) ?? about[0];
    if (where === 'cell' && of && at) {
      const column = all.find((c) => c.target === d.target) ?? all.find((c) => c.target === (resolved && runOf(resolved, d.lru!).target)) ?? FLIGHT_SOFTWARE;
      return toCell(of.id, at.key, column);
    }
    // Routing: the message of the value, or the realization that has the frame or channel.
    const holds = project.realizations.find((r) => r.frames.some((f) => f.id === d.record) || r.channels?.some((c) => c.id === d.record));
    navigate('routing', at?.messages[0].id ?? holds?.messageId, holds ? { realization: holds.id } : undefined);
  };

  const from = (m: Message) => sourceOf(project, m.id) ?? m.id;
  const sourceless = openVariables(project, device);
  /** Sources that all of them can be from, for one button instead of one for each. */
  const together = sourceless.length > 1 ? sourceless[0].sources.filter((m) => sourceless.every((x) => x.sources.includes(m))) : [];
  /** One edit of names. Then the focus goes to the first cell that it was about, or to what says what was done. */
  const actOnNames: ActOnNames = (make, done, of, to) => {
    const made = make(project);
    if (made.done) update((p) => make(p).project);
    setStatus([made.done ? `${done}. Undo takes it back.` : '', made.refused].filter(Boolean).join(' '), made.done ? namesChanged(of) : undefined);
    const col = to && all.find((c) => c.target === to.target)?.key;
    const own = to && project.devices.find((d) => (d.uid ?? d.id) === to.path.device);
    if (made.done && col && own?.id === device) {
      setDrawer(false);
      setKept(rowKeyOf(to.path));
      setChosen({ row: rowKeyOf(to.path), col });
      setToShow({ row: rowKeyOf(to.path), col });
    } else requestAnimationFrame(() => statusAt.current?.focus());
  };
  const give = (of: OpenVariable[], m: Message) => {
    const at = of[0].mapping.signalId;
    update((p) => givenSource(p, device, of, m.id));
    setStatus(`${list(of.map((x) => x.mapping.variable || 'A variable without a name'))} ${of.length === 1 ? 'is' : 'are'} from ${from(m)}. Undo takes it back.`, (p) => of.every((x) => !p.mappings.includes(x.mapping)));
    // The button is gone, and the variable is in another row now.
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>(`tr[data-message~="${m.id}"][data-signal="${at}"] [data-col="fsw"]`)?.focus());
  };

  const exportCsv = () => saveFile(`software-mapping-${device}.csv`, bindingsToCsv(project, device));
  /** The file that was chosen, until it is applied or given up. */
  const [csv, setCsv] = useState<{ device: string; name: string; text: string }>();

  const importCsv = async (file: File) => {
    const text = await file.text();
    setStatus('');
    setCsv({ device, name: file.name, text });
  };
  const csvDone = (said?: string) => {
    setCsv(undefined);
    setStatus(said ?? '');
    fileButton.current?.focus();
  };

  const head = (
    <PageHead
      title="Signal bindings"
      lede="For one LRU, every path by which it sends or receives a signal, and what software calls the signal there. A path is a signal in one frame at one port. The paths come from Routing and the layouts, and are changed there; the names are entered here. Discretes have names for targets and recorders only."
    >
      <ConfigurationPicker device={device} editing={editing} onEditing={setEditing} />
      {device && (
        <div className="bd-actions">
          <button type="button" className={'btn' + (resolved ? ' primary' : '')} disabled={!resolved} aria-expanded={checking && !!resolved} onClick={() => (checking ? setChecking(false) : showList())}>Check connections</button>
          <ExportPlan configuration={configuration} onSaid={setStatus} />
        </div>
      )}
    </PageHead>
  );
  if (!device) {
    return (
      <Page>
        {head}
        {picked && <p className="callout warn" role="status">{picked} is not an LRU in this project.{project.devices.length > 0 && ' Choose one below.'}</p>}
        {project.devices.length > 0
          ? <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={device} onChange={pickDevice} />
          : <Panel><p>Add an LRU first, on <Go to="devices">LRUs</Go>.</p></Panel>}
        <SetAside target={target} />
      </Page>
    );
  }

  // The inspector shows the cell of a target: that of flight software while the signal or role of a row is chosen.
  const row = listed.find((r) => r.key === chosen?.row);
  const column = columns.find((c) => c.key === chosen?.col) ?? columns[0] ?? all.find((c) => c.key === FLIGHT_SOFTWARE.key)!;
  const inspector = row ? (
    <BindingInspector
      project={project} row={row} column={column} cell={cellOf(row, column)} simulationShown={columns.some((c) => c.key === SIMULATION.key)}
      waiting={waitingAt.get(row.value) ?? []} onAct={actOnNames}
      onCommit={commit}
      refusalOf={refusalOf}
      onLeave={() => { cellNode({ row: row.key, col: column.key })?.focus(); }}
      onGive={(cell, m) => give([cell.open!], m)}
    />
  ) : <p className="muted">Select a cell to see its name and its path.</p>;

  /** Up to the grid, and what follows it. The inspector stands between them in the document, so that Tab goes on to it. */
  const top = (
    <>
      {together.length > 0 && (
        <section className="callout warn stack" aria-label="Variables without a source">
          <p>{sourceless.length} variables do not say which source they are for: {list(sourceless.map((x) => x.mapping.variable || 'one without a name'))}.</p>
          <div className="row"><Editing>{together.map((m) => <button key={m.id} type="button" className="btn" onClick={() => give(sourceless, m)}>All are from {from(m)}</button>)}</Editing></div>
        </section>
      )}
      {waiting.length > 0 && <div ref={open} tabIndex={-1}><AssignAll project={project} device={device} waiting={waiting} shown={filter.open} onShow={() => { setKept(undefined); setFilter({ ...ALL, open: true }); }} onAct={actOnNames} /></div>}
      {checking && resolved && (
        <div ref={checkList} tabIndex={-1} role="region" aria-label="Check connections">
          <CheckList project={project} diagnostics={resolved.diagnostics} onResolve={resolveIt} onClose={() => setChecking(false)} />
        </div>
      )}
      {asked && <KeyPicker asked={asked} columns={all} onAnswer={answered} />}
      <Panel title={device} note={<span>{countOf(rows)}</span>}>
        {rows.length === 0 ? (
          <p>Nothing is routed to or from {device}. <Go to="routing">Open Routing</Go></p>
        ) : listed.length === 0 ? (
          <div className="stack">
            <p>No path of {device} matches: {[filter.role === 'All' ? '' : filter.role, filter.bus, filter.unbound ? 'unbound only' : '', filter.open ? 'not assigned only' : ''].filter(Boolean).join(', ')}.</p>
            <div><button type="button" className="btn" onClick={() => setFilter(ALL)}>Clear filters</button></div>
          </div>
        ) : (
          <BindingsGrid
            device={device} rows={listed} grouped={grouped} columns={columns} cellOf={cellOf} marks={columnMarks(configuration, lru?.uid ?? device)}
            openCount={(c) => ({
              unbound: (run ? c.target === run.target : c.needed) ? rows.filter((r) => cellOf(r, c).state === 'needed').length : undefined,
              waiting: waiting.filter((x) => x.lru === device && targetOf(x.record) === c.target && (c.key !== SIMULATION.key)).length,
            })}
            notice={(r) => { const own = waitingAt.get(r.value)!; return own.length > 0 && <WaitingNames project={project} waiting={own} onAct={actOnNames} passed />; }}
            onNoPath={noPath}
            read={(r, c, f) => c.read(project, r, f)}
            chosen={chosen} onChoose={setChosen}
            onCommit={enter}
            refusalOf={(r, c, v) => enterCell(project, all, r, c, v).refused}
            onProperties={narrow ? () => setDrawer(true) : undefined}
          />
        )}
        {bound && <p className="bd-bound" role="status">{bound}</p>}
        {refused && listed.some((r) => r.key === refused.row) && (
          <p className="bd-bound bd-no" role="alert">{refused.text} {refused.message !== undefined && <Go to="routing" param={refused.message}>Make a path on Routing</Go>}</p>
        )}
      </Panel>
    </>
  );
  const rest = (
    <>
      <ConnectionPreview project={project} resolved={resolved} configuration={configuration} row={row} paths={row ? rows.filter((r) => r.value === row.value) : []} onPath={(to) => { setKept(to.key); setChosen({ row: to.key, col: column.key }); }} />
      <SetAside target={target} />
      {rows.length > 0 && <FillBindings key={device} device={device} onSaid={setStatus} />}
      <div ref={files} tabIndex={-1}>
        <Panel title="Bulk edit">
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
            The bindings of {device}, of every target, can be filled in from a spreadsheet or a script: a row for each, keyed by signal ID. A file is shown before anything changes.
          </div>
          <div className="row">
            <span className="with-hint"><Editing><button ref={fileButton} type="button" className="btn" onClick={() => fileRef.current?.click()}>Import CSV</button></Editing><Hint of={HINTS.importCsv} /></span>
            <UntilChecked><button type="button" className="btn" onClick={exportCsv}>Export CSV</button></UntilChecked>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              aria-label="CSV file to import"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importCsv(f);
                e.target.value = '';
              }}
            />
          </div>
          {csv?.device === device && <Editing><CsvPreview device={device} name={csv.name} text={csv.text} onDone={csvDone} /></Editing>}
        </Panel>
      </div>
    </>
  );

  // One is in the box that it was typed in, and needs no line while that box is on the page.
  const held = [...drafts.held].filter(([place]) => { const x = boxOf(place); return x.device !== device || x.row !== row?.key || x.col !== column.key; });
  const toDraft = (place: string) => {
    const x = boxOf(place);
    if (x.device !== device) pickDevice(x.device);
    setFilter(ALL);
    setHidden(hidden.filter((h) => h !== x.col));
    setChosen({ row: x.row, col: x.col });
    setToShow({ row: x.row, col: x.col });
    if (narrow) setDrawer(true);
  };

  return (
    <Drafts value={drafts}>
    <Page>
      {head}
      <FindName
        search={search} onSearch={setSearch}
        onOpen={(hit) => { found.current = hit.col; setFilter(ALL); setHidden(hidden.filter((x) => x !== hit.col)); }}
        onClear={() => { setSearch(''); setKept(undefined); setFilter(ALL); }}
      />
      <div className="bd-bar">
        <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={device} onChange={pickDevice} />
        {(buses.length > 1 || filter.bus) && (
          <label className="row">Bus
            <select value={filter.bus} onChange={(e) => { setKept(undefined); setFilter({ ...filter, bus: e.target.value }); }}>
              <option value="">All buses</option>
              {[...new Set([...buses, ...(filter.bus ? [filter.bus] : [])])].map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
        )}
        <ChipGroup label="Role" options={ROLES} value={filter.role} onChange={(role) => { setKept(undefined); setFilter({ ...filter, role }); }} />
        <label className="row"><input type="checkbox" checked={filter.unbound} onChange={(e) => { setKept(undefined); setFilter({ ...filter, unbound: e.target.checked }); }} /> Unbound only</label>
        <label className="row"><input type="checkbox" checked={filter.open} onChange={(e) => { setKept(undefined); setFilter({ ...filter, open: e.target.checked }); }} /> Not assigned only</label>
        <label className="row"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by signal</label>
        {narrow && <button type="button" className="btn" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>Properties</button>}
        {status && <span ref={statusAt} tabIndex={-1} role="status" className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{status}</span>}
        <TargetBar columns={all} hidden={hidden} onHidden={setHidden} open={targets} onOpen={setTargets} />
      </div>
      {project.integrationNewer === undefined && <ResultLine diagnostics={resolved?.diagnostics} at={step} onStep={setStep} onResolve={resolveIt} onList={showList} />}
      {held.length > 0 && (
        <section className="callout warn stack" aria-label="Not applied">
          <p><strong>Typed and not applied.</strong> These entries were refused or left before Enter. They stay here until you apply or discard them, and Save does not take them.</p>
          {held.map(([place, d]) => (
            <div key={place} className="row">
              <span><span className="mono">{d.text}</span> in {d.label}</span>
              <button type="button" className="btn" aria-label={`Go to ${d.label}`} onClick={() => toDraft(place)}>Go to it</button>
              <button type="button" className="btn" aria-label={`Discard ${d.text}`} onClick={() => drafts.hold(place)}>Discard</button>
            </div>
          ))}
        </section>
      )}
      <div ref={page}>
        {narrow ? (
          <div className="stack">
            {top}
            {drawer && (
              <aside className="bd-drawer stack" role="dialog" aria-label="Binding" onKeyDown={(e) => { if (e.key === 'Escape') { setDrawer(false); if (chosen) cellNode(chosen)?.focus(); } }}>
                <div><button type="button" className="btn" autoFocus onClick={() => { setDrawer(false); if (chosen) cellNode(chosen)?.focus(); }}>Close</button></div>
                {inspector}
              </aside>
            )}
            {rest}
          </div>
        ) : (
          <div className="bd-cols">
            <div className="bd-top">{top}</div>
            <aside className="bd-side"><Panel title="Binding">{inspector}</Panel></aside>
            <div className="bd-rest">{rest}</div>
          </div>
        )}
      </div>
    </Page>
    </Drafts>
  );
}
