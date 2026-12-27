import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { NotApplied } from '../components/bindings/NotApplied';
import { asideNames, SetAside } from '../components/bindings/SetAside';
import { AssignAll } from '../components/bindings/WaitingNames';
import { Drafts } from '../components/bindings/DraftInput';
import { useBindingEditing } from '../components/bindings/useBindingEditing';
import { boxOf } from '../components/bindings/useDrafts';
import { CheckList } from '../components/bindings/CheckList';
import { CsvPreview } from '../components/bindings/CsvPreview';
import { FillMany } from '../components/bindings/FillMany';
import { FILLING } from '../components/bindings/fillParts';
import { ConnectionPreview } from '../components/bindings/ConnectionPreview';
import { ExportPlan } from '../components/bindings/ExportPlan';
import { ResultLine } from '../components/bindings/ResultLine';
import { ConfigurationPicker } from '../components/bindings/ConfigurationPicker';
import { TargetBar } from '../components/bindings/TargetBar';
import '../components/bindings/bindings.css';
import { FindName } from '../components/FindName';
import { Hint } from '../components/Hint';
import { UntilChecked } from '../components/UntilChecked';
import { useArrival } from '../components/useArrival';
import { ChipGroup, Page, PageHead, Panel, PickOne } from '../components/ui';
import { isOf, runOf } from '../../core/bindings/cells';
import { FLIGHT_SOFTWARE, type Column } from '../../core/bindings/columns';
import { isObserver } from '../../core/bindings/edit';
import { valueOf } from '../../core/bindings/bound';
import { leadOf } from '../../core/bindings/findings';
import { setAside } from '../../core/bindings/follow';
import type { Diagnostic } from '../../core/bindings/resolve';
import { discreteRows } from '../../core/bindings/discretes';
import { isDiscrete, isNoPath, pathRows, subjectOf, type GridRow, type PathRow } from '../../core/bindings/rows';
import { HINTS } from '../lib/hints';
import { useNarrow } from '../lib/panel';
import { Go, navigate, showRecord, useRoute, type Route } from '../lib/router';
import { list, plural } from '../../core/routing';
import { saveFile } from '../lib/saveFile';
import { bindingsToCsv } from '../../core/bindings/csv';
import { leaving } from '../lib/openEdits';
import { openVariables } from '../../core/sources';
import { useView } from '../lib/useView';
import { NamedViews } from '../components/NamedViews';
import { useProject } from '../model/store';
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
/** The filters, the grouping, the search and the columns that are hidden. */
const STANDARD_VIEW = { ...ALL, grouped: true, search: '', hidden: [] as string[] };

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
  const { project } = useProject();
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
  const pickDevice = (id: string) => { setDevice(id); setKept(undefined); showRecord(id); };
  const known = project.devices.some((d) => d.id === picked);
  // Without a choice the first device is shown. One that was asked for and is not there is reported instead.
  const device = known ? picked : picked ? '' : project.devices[0]?.id ?? '';
  useEffect(() => { if (device && device !== lastDevice) keepDevice(device); }, [device, lastDevice, keepDevice]);

  const rows = useMemo((): GridRow[] => [...pathRows(project, device), ...discreteRows(project, device)], [project, device]);
  const busOf = (r: GridRow) => (isDiscrete(r) ? r.link : r.path?.bus);
  const {
    all, hidden, setHidden, configuration, resolved, cellOf, waiting, waitingAt, chosen, setChosen, kept, setKept, setToShow,
    drawer, setDrawer, status, setStatus, statusAt, drafts, page, cellNode, actOnNames, give, from, grid, said, inspector: inspectorOf, picker,
  } = useBindingEditing({ device, rows, view: 'software' });
  const unbound = (row: GridRow) => all.some((c) => cellOf(row, c).state === 'needed');
  const arranged = grouped ? rows : [...rows].sort(byPath);
  const listed = arranged.filter((r) => (filter.role === 'All' || r.role === filter.role) && (!filter.bus || busOf(r) === filter.bus)
    && ((!filter.unbound || unbound(r)) && (!filter.open || waitingAt.get(r.value)!.length > 0) || r.key === kept));
  const buses = [...new Set(rows.flatMap((r) => busOf(r) ?? []))];

  const narrow = useNarrow();
  /** The LRU for which Fill many is open. */
  const [filling, setFilling] = useState<string>();
  const fillButton = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);

  // A link to a row is followed once: coming back keeps the cell that was chosen since.
  const route = useRoute();
  const [arrived, setArrived] = useView<Route | undefined>('software/arrived', undefined);
  const [editing, setEditing] = useState(false);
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
  // From the warning about Flight software: Fill many opens at its column.
  const asksFill = target?.show === 'fill';
  useEffect(() => {
    if (!asksFill || device !== paramDevice || arrived === route) return;
    setArrived(route);
    setFilter(ALL);
    setHidden(hidden.filter((x) => x !== FLIGHT_SOFTWARE.key));
    setFilling(device);
    requestAnimationFrame(() => { fillButton.current?.scrollIntoView?.({ block: 'start' }); fillButton.current?.focus(); });
  }, [route, asksFill, device, paramDevice, arrived, setArrived, setFilter, hidden, setHidden]);
  /** To where what was found is mended. */
  const resolveIt = (d: Diagnostic) => {
    const where = leadOf(project, d);
    if (where === 'configuration') return setEditing(true);
    if (where === 'target') return navigate('endpoints', d.target, undefined, true);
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

  const sourceless = openVariables(project, device);
  /** Sources that all of them can be from, for one button instead of one for each. */
  const together = sourceless.length > 1 ? sourceless[0].sources.filter((m) => sourceless.every((x) => x.sources.includes(m))) : [];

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
      lede="For one LRU, every path by which it sends or receives a signal, and what software calls the signal there. A path is a signal in one frame at one port. The paths follow from the subscriptions, the wiring and the layouts, and are changed where those are set, such as on Receives of the LRU; the names are entered here. A discrete has a row at each LRU that it joins."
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
          : <Panel><p>Add an LRU first, on <Go to="devices">Installed LRUs</Go>.</p></Panel>}
        <SetAside target={target} />
      </Page>
    );
  }

  const { row, column, node: inspector } = inspectorOf(listed);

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
      {picker}
      <Panel title={device} note={<span>{countOf(rows)}</span>}>
        {/* Above the grid, so that many names at once is seen before the first is typed. */}
        {rows.length > 0 && (
          <div className="bd-fill-open">
            <Editing><button ref={fillButton} type="button" className="btn" aria-expanded={filling === device} onClick={() => { setStatus(''); if (filling === device) leaving(() => setFilling(undefined), FILLING); else setFilling(device); }}>Fill many...</button></Editing>
          </div>
        )}
        {rows.length > 0 && filling === device && (
          <FillMany
            key={`${device} ${asksFill}`}
            device={device}
            // An endpoint of one's own comes first: flight software is often named already.
            endpoint={(!asksFill && all.find((c) => c.apart && !isObserver(project, c.target))?.target) || FLIGHT_SOFTWARE.target}
            listed={listed.flatMap((r) => (isNoPath(r) ? [] : [r.key]))}
            onClose={(said) => { setFilling(undefined); setStatus(said ?? ''); fillButton.current?.focus(); }}
          />
        )}
        {rows.length === 0 ? (
          <p>Nothing is routed to or from {device}. What it receives is chosen on its Receives page. <Go to="devices" param={device}>Open {device}</Go> · <Go to="routing">Open Routing</Go></p>
        ) : listed.length === 0 ? (
          <div className="stack">
            <p>No path of {device} matches: {[filter.role === 'All' ? '' : filter.role, filter.bus, filter.unbound ? 'unbound only' : '', filter.open ? 'not assigned only' : ''].filter(Boolean).join(', ')}.</p>
            <div><button type="button" className="btn" onClick={() => setFilter(ALL)}>Clear filters</button></div>
          </div>
        ) : (
          grid(listed, { grouped, arranged, onProperties: narrow ? () => setDrawer(true) : undefined })
        )}
        {said(listed)}
      </Panel>
    </>
  );
  const rest = (
    <>
      <ConnectionPreview project={project} resolved={resolved} configuration={configuration} row={row} paths={row ? rows.filter((r) => r.value === row.value) : []} onPath={(to) => { setKept(to.key); setChosen({ row: to.key, col: column.key }); }} />
      <SetAside target={target} />
      <div ref={files} tabIndex={-1}>
        <Panel title="Bulk edit">
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
            The bindings of {device}, of every endpoint, can be filled in from a spreadsheet or a script: a row for each, keyed by signal ID. A file is shown before anything changes.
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
        <NamedViews
          table="bindings" now={{ ...filter, grouped, search, hidden }} standard={STANDARD_VIEW}
          apply={({ grouped: g, search: s, hidden: h, ...f }) => { setKept(undefined); setFilter(f); setGrouped(g); setSearch(s); setHidden(h); }}
        />
        {narrow && <button type="button" className="btn" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>Properties</button>}
        {status && <span ref={statusAt} tabIndex={-1} role="status" className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{status}</span>}
        <TargetBar columns={all} hidden={hidden} onHidden={setHidden} />
      </div>
      {project.integrationNewer === undefined && <ResultLine diagnostics={resolved?.diagnostics} at={step} onStep={setStep} onResolve={resolveIt} onList={showList} />}
      <NotApplied held={held} onGo={toDraft} onDiscard={(place) => drafts.hold(place)} />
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
