import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScreenProps } from '../App';
import { BindingInspector } from '../components/bindings/BindingInspector';
import { BindingsGrid, type At } from '../components/bindings/BindingsGrid';
import { SetAside } from '../components/bindings/SetAside';
import { ConfigurationPicker } from '../components/bindings/ConfigurationPicker';
import { KeyPicker, type Asked } from '../components/bindings/KeyPicker';
import { TargetBar } from '../components/bindings/TargetBar';
import '../components/bindings/bindings.css';
import { useConfiguration } from '../components/bindings/useConfiguration';
import { FindName } from '../components/FindName';
import { Hint } from '../components/Hint';
import { UntilChecked } from '../components/UntilChecked';
import { useArrival, focusHere } from '../components/useArrival';
import { ChipGroup, Columns, Page, PageHead, Panel, PickOne } from '../components/ui';
import { cellsOf, type Cell } from '../lib/bindings/cells';
import { columnMarks } from '../lib/bindings/configurations';
import { columnsOf, FLIGHT_SOFTWARE, SIMULATION, type Column } from '../lib/bindings/columns';
import { enterCell } from '../lib/bindings/quickEntry';
import { valueRows, type ValueRow } from '../lib/bindings/rows';
import { HINTS } from '../lib/hints';
import { useNarrow } from '../lib/panel';
import { Go, showRecord, useRoute, type Route } from '../lib/router';
import { list } from '../lib/routing';
import { saveFile } from '../lib/saveFile';
import { applyCsv, mappingsToCsv } from '../lib/softwareCsv';
import { givenSource, openVariables, sourceOf, type OpenVariable } from '../lib/sources';
import { useView } from '../lib/useView';
import { useProject } from '../model/store';
import type { Message } from '../model/types';

/** Signal bindings (docs/design/signal-bindings.md, section 11). Its address is still "software", so that links arrive. */

const ROLES = ['All', 'Sends', 'Receives'] as const;
interface Filter {
  role: (typeof ROLES)[number];
  unbound: boolean;
}
const ALL: Filter = { role: 'All', unbound: false };

export function Software({ param, target }: ScreenProps) {
  const files = useArrival<HTMLDivElement>(target, target?.show === 'files');
  const { project, update } = useProject();
  // The address is a device, or "device~signal" to arrive at one signal's row. `target` names the message where the LRU has the signal from several sources.
  const [paramDevice, focusSignal] = (param ?? '').split('~');
  const [picked, setDevice] = useState(paramDevice);
  const [lastParam, setLastParam] = useState(paramDevice);
  if (paramDevice !== lastParam) {
    setLastParam(paramDevice);
    if (paramDevice) setDevice(paramDevice);
  }
  const [filter, setFilter] = useView<Filter>('software/filter', ALL);
  const [chosen, setChosen] = useView<At | undefined>('software/cell', undefined);
  /** The row last edited, which stays listed although it is not unbound any more. */
  const [kept, setKept] = useState<string>();
  const pickDevice = (id: string) => { setDevice(id); setKept(undefined); showRecord(id); };
  const known = project.devices.some((d) => d.id === picked);
  // Without a choice the first device is shown. One that was asked for and is not there is reported instead.
  const device = known ? picked : picked ? '' : project.devices[0]?.id ?? '';

  const rows = useMemo(() => valueRows(project, device), [project, device]);
  const all = useMemo(() => columnsOf(project), [project]);
  /** Columns that are hidden. It is how the page is looked at, and no part of the project. */
  const [hidden, setHidden] = useView<string[]>('software/hidden', []);
  const columns = useMemo(
    () => all.filter((c) => !hidden.includes(c.key) && (c.shown(project) || (c.key === SIMULATION.key && chosen?.col === c.key))),
    [all, hidden, project, chosen?.col],
  );
  const cells = useMemo(() => cellsOf(project, device, rows, all), [project, device, rows, all]);
  const cellOf = (row: ValueRow, column: Column): Cell => cells.get(row.key)![all.indexOf(column)];
  const unbound = (row: ValueRow) => all.some((c) => c.needed && cellOf(row, c).state === 'needed');
  const listed = rows.filter((r) => (filter.role === 'All' || r.role === filter.role) && (!filter.unbound || unbound(r) || r.key === kept));

  const [configuration] = useConfiguration();
  const lru = project.devices.find((d) => d.id === device);

  const narrow = useNarrow();
  const [drawer, setDrawer] = useState(false);
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const cellNode = (at: At) => page.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(at.row)}"] [data-col="${at.col}"]`);

  // A link to a row is followed once: coming back keeps the cell that was chosen since.
  const route = useRoute();
  const [arrived, setArrived] = useView<Route | undefined>('software/arrived', undefined);
  const [toShow, setToShow] = useState<At>();
  useEffect(() => {
    if (!focusSignal || device !== paramDevice || arrived === route) return;
    const row = rows.find((r) => r.signal.id === focusSignal && r.messages.some((m) => m.id === target?.message)) ?? rows.find((r) => r.signal.id === focusSignal);
    if (!row) return;
    const at = { row: row.key, col: FLIGHT_SOFTWARE.key };
    setArrived(route);
    setFilter(ALL);
    setHidden(hidden.filter((x) => x !== FLIGHT_SOFTWARE.key));
    setChosen(at);
    setToShow(at);
  }, [route, device, paramDevice, focusSignal, target?.message, rows, arrived, setArrived, setFilter, setChosen, hidden, setHidden]);
  useEffect(() => {
    if (!toShow) return;
    const el = cellNode(toShow);
    el?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    return focusHere(el);
  }, [toShow]);

  const commit = (row: ValueRow, column: Column, field: string, value: string) => {
    update((p) => column.write(p, row, field, value).project ?? p);
    setKept(row.key);
    setStatus('');
  };
  const refusalOf = (row: ValueRow, column: Column, field: string, value: string) => column.write(project, row, field, value).refused;

  /** An entry in a cell that begins with a key no target has, until a target is chosen. */
  const [asked, setAsked] = useState<Asked>();
  const enter = (row: ValueRow, column: Column, text: string) => {
    const entry = enterCell(project, all, row, column, text);
    if (entry.unknown !== undefined) {
      setAsked({ row, column, text, prefix: entry.unknown, path: entry.path });
      return;
    }
    setAsked(undefined);
    if (!entry.column) return;
    commit(row, entry.column, entry.column.fields[0].key, entry.path);
    if (entry.column !== column) setStatus(`${entry.path} is bound for ${entry.column.name}${columns.includes(entry.column) ? '' : ', whose column is hidden'}.`);
  };
  const answered = (to?: { column: Column; path: string }) => {
    if (!asked) return;
    setAsked(undefined);
    if (to) commit(asked.row, to.column, to.column.fields[0].key, to.path);
    cellNode({ row: asked.row.key, col: asked.column.key })?.focus();
  };

  const open = openVariables(project, device);
  const from = (m: Message) => sourceOf(project, m.id) ?? m.id;
  /** Sources that all of them can be from, for one button instead of one for each. */
  const together = open.length > 1 ? open[0].sources.filter((m) => open.every((x) => x.sources.includes(m))) : [];
  const give = (of: OpenVariable[], m: Message) => {
    const at = of[0].mapping.signalId;
    update((p) => givenSource(p, device, of, m.id));
    setStatus(`${list(of.map((x) => x.mapping.variable || 'A variable without a name'))} ${of.length === 1 ? 'is' : 'are'} from ${from(m)}. Undo takes it back.`);
    // The button is gone, and the variable is in another row now.
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>(`tr[data-message~="${m.id}"][data-signal="${at}"] [data-col="fsw"]`)?.focus());
  };

  const exportCsv = () => saveFile(`software-mapping-${device}.csv`, mappingsToCsv(project, device));

  const importCsv = async (file: File) => {
    const r = applyCsv(project, device, await file.text());
    update((p) => ({ ...p, mappings: r.mappings }));
    setStatus(`Imported ${r.applied} rows for ${device}${r.skipped ? `, skipped ${r.skipped}` : ''}. Save to keep them.`);
  };

  const head = (
    <PageHead
      title="Signal bindings"
      lede="For one LRU, every value it sends or receives, and what software calls it. The list of values comes from Routing; the names belong to this LRU alone."
    >
      <ConfigurationPicker device={device} />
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
      onCommit={commit}
      refusalOf={refusalOf}
      onLeave={() => { cellNode({ row: row.key, col: column.key })?.focus(); }}
      onGive={(cell, m) => give([cell.open!], m)}
    />
  ) : <p className="muted">Select a cell to see where its value is sent.</p>;

  const main = (
    <>
      {together.length > 0 && (
        <section className="callout warn stack" aria-label="Variables without a source">
          <p>{open.length} variables do not say which source they are for: {list(open.map((x) => x.mapping.variable || 'one without a name'))}.</p>
          <div className="row">{together.map((m) => <button key={m.id} type="button" className="btn" onClick={() => give(open, m)}>All are from {from(m)}</button>)}</div>
        </section>
      )}
      {asked && <KeyPicker asked={asked} columns={all} onAnswer={answered} />}
      <Panel title={device} note={<span>{rows.length === 1 ? '1 value' : `${rows.length} values`}</span>}>
        {rows.length === 0 ? (
          <p>Nothing is routed to or from {device}. <Go to="routing">Open Routing</Go></p>
        ) : listed.length === 0 ? (
          <div className="stack">
            <p>No value of {device} matches: {[filter.role === 'All' ? '' : filter.role, filter.unbound ? 'unbound only' : ''].filter(Boolean).join(', ')}.</p>
            <div><button type="button" className="btn" onClick={() => setFilter(ALL)}>Clear filters</button></div>
          </div>
        ) : (
          <BindingsGrid
            device={device} rows={listed} columns={columns} cellOf={cellOf} marks={columnMarks(configuration, lru?.uid ?? device)}
            openCount={(c) => rows.filter((r) => cellOf(r, c).state === 'needed').length}
            read={(r, c, f) => c.read(project, r, f)}
            chosen={chosen} onChoose={setChosen}
            onCommit={enter}
            refusalOf={(r, c, v) => enterCell(project, all, r, c, v).refused}
          />
        )}
      </Panel>
      {/* Variables whose source is gone are listed here too, when that comes (lib/sources.ts lostVariables). */}
      <SetAside target={target} />
      <div ref={files} tabIndex={-1}>
        <Panel title="Bulk edit">
          <div style={{ fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>
            Bindings of flight software and simulation can be filled in from a spreadsheet or a script through the API, keyed by signal ID.
          </div>
          <div className="row">
            <span className="with-hint"><button type="button" className="btn" onClick={() => fileRef.current?.click()}>Import CSV</button><Hint of={HINTS.importCsv} /></span>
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
        </Panel>
      </div>
    </>
  );

  return (
    <Page>
      {head}
      <FindName />
      <div className="bd-bar">
        <PickOne label="LRU" options={project.devices.map((d) => d.id)} value={device} onChange={pickDevice} />
        <ChipGroup label="Role" options={ROLES} value={filter.role} onChange={(role) => { setKept(undefined); setFilter({ ...filter, role }); }} />
        <label className="row"><input type="checkbox" checked={filter.unbound} onChange={(e) => { setKept(undefined); setFilter({ ...filter, unbound: e.target.checked }); }} /> Unbound only</label>
        {narrow && <button type="button" className="btn" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>Properties</button>}
        {status && <span role="status" className="muted" style={{ marginLeft: 'auto', fontSize: 13 }}>{status}</span>}
        <TargetBar columns={all} hidden={hidden} onHidden={setHidden} />
      </div>
      <div ref={page}>
        {narrow ? (
          <>
            <div className="stack">{main}</div>
            {drawer && (
              <aside className="bd-drawer stack" role="dialog" aria-label="Binding" onKeyDown={(e) => { if (e.key === 'Escape') { setDrawer(false); if (chosen) cellNode(chosen)?.focus(); } }}>
                <div><button type="button" className="btn" autoFocus onClick={() => { setDrawer(false); if (chosen) cellNode(chosen)?.focus(); }}>Close</button></div>
                {inspector}
              </aside>
            )}
          </>
        ) : <Columns main={main} aside={<Panel title="Binding">{inspector}</Panel>} />}
      </div>
    </Page>
  );
}
