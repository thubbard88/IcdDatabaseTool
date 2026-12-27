import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cellsOf, runOf, type Cell } from '../../../core/bindings/cells';
import { columnMarks } from '../../../core/bindings/configurations';
import { endpointCountAt } from '../../../core/bindings/counts';
import { columnsOf, FLIGHT_SOFTWARE, NO_PATH, SIMULATION, type Column } from '../../../core/bindings/columns';
import { enterCell } from '../../../core/bindings/quickEntry';
import { resolvedFor } from '../../../core/bindings/resolved';
import { rowKeyOf, type GridRow, type PathRow } from '../../../core/bindings/rows';
import { targetOf, waitingNames, type Waiting } from '../../../core/bindings/waiting';
import { cameBack, Go } from '../../lib/router';
import { list, plural } from '../../../core/routing';
import { givenSource, sourceOf, type OpenVariable } from '../../../core/sources';
import { useView } from '../../lib/useView';
import { useProject } from '../../model/store';
import type { Message } from '../../../core/model/types';
import { focusHere } from '../useArrival';
import { BindingInspector } from './BindingInspector';
import { BindingsGrid, type At } from './BindingsGrid';
import './bindings.css';
import { useConfiguration } from './useConfiguration';
import { useDrafts } from './useDrafts';
import { useNameEntry } from './useNameEntry';
import { useSaid } from './useSaid';
import { WaitingNames, type ActOnNames } from './WaitingNames';

/**
 * Entering names in the grid of Signal bindings: the cells of the rows, the inspector, and the names that are not assigned.
 * What an entry does, and why one is refused, is in useNameEntry, which the table of software variables has too.
 */
export function useBindingEditing({ device, rows, view }: {
  /** The LRU by name. */
  device: string;
  /** Those that the editor is about, whether all are listed or not. */
  rows: GridRow[];
  /** Under which keys the chosen cell and the last refusal are kept while the folder is open. */
  view: string;
}) {
  const { project, update } = useProject();
  const statusAt = useRef<HTMLSpanElement>(null);
  const [chosen, setChosen] = useView<At | undefined>(`${view}/cell`, undefined);
  /** The row last edited, which stays listed although it is not unbound any more. */
  const [kept, setKept] = useState<string>();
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

  const [drawer, setDrawer] = useState(false);
  /** Where an entry was bound for another column than the one it was typed in. */
  const [bound, setBound] = useSaid();
  const drafts = useDrafts();
  const [toScroll, setToScroll] = useState<At>();
  const page = useRef<HTMLDivElement>(null);
  const cellNode = (at: At) => page.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(at.row)}"] [data-col="${at.col}"]`);

  /** A cell to bring into view and give the focus, once it is drawn. */
  const [toShow, setToShow] = useState<At>();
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

  const { commit: write, enter: enterAt, refused, setRefused, picker, status, setStatus, actOnNames: act } = useNameEntry({
    view, all,
    onTaken: ({ rows: [row] }) => { setKept(row.key); setBound(''); },
    onElsewhere: ({ rows: [row], column }, path) => boundElsewhere(row, column, path),
    onAnswered: ({ rows: [row], column }) => cellNode({ row: row.key, col: column.key })?.focus(),
  });
  const commit = (row: GridRow, column: Column, field: string, value: string) => { write({ rows: [row], column }, field, value); };
  const enter = (row: GridRow, column: Column, text: string) => enterAt({ rows: [row], column }, text);
  /** Names that were pasted, one for each row from the chosen cell down, as one edit. An empty line leaves its cell. */
  const pasteColumn = (into: GridRow[], column: Column, values: string[]) => {
    const written = (p: typeof project) => {
      let next = p;
      let done = 0;
      let replaced = 0;
      const left: string[] = [];
      into.forEach((row, i) => {
        if (!values[i]) return;
        const x = column.write(next, row, column.fields[0].key, values[i]);
        if (x.refused !== undefined) return left.push(`${values[i]}: ${x.refused}`);
        if (x.project !== next) { done += 1; replaced += Number(!!column.read(next, row, column.fields[0].key)); }
        next = x.project;
      });
      return { next, done, replaced, left };
    };
    const { done, replaced, left } = written(project);
    const over = values.slice(into.length).filter(Boolean).length;
    if (done) update((p) => written(p).next);
    setRefused(left.length || over ? { row: into[0].key, text: [left.length ? `${plural(left.length, 'name')} not taken. ${left[0]}` : '', over ? `${plural(over, 'pasted name')} without a row.` : ''].filter(Boolean).join(' ') } : undefined);
    setStatus(done ? `Pasted ${plural(done, 'name')}${replaced ? `, ${replaced} in place of another` : ''}. Undo takes ${done === 1 ? 'it' : 'them all'} back.` : '');
    setBound('');
  };
  const noPath = (row: PathRow) => setRefused({ row: row.key, text: NO_PATH, message: row.messages[0].id });
  const refusalOf = (row: GridRow, column: Column, field: string, value: string) => column.write(project, row, field, value).refused;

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
  /** One edit of names. Then the focus goes to the first cell that it was about, or to what says what was done. */
  const actOnNames: ActOnNames = (make, done, of, to) => {
    const made = act(make, done, of);
    const col = to && all.find((c) => c.target === to.target)?.key;
    const own = to && project.devices.find((d) => (d.uid ?? d.id) === to.path.device);
    if (made.done && col && own?.id === device) {
      setDrawer(false);
      setKept(rowKeyOf(to.path));
      setChosen({ row: rowKeyOf(to.path), col });
      setToShow({ row: rowKeyOf(to.path), col });
    } else requestAnimationFrame(() => statusAt.current?.focus());
  };
  const from = (m: Message) => sourceOf(project, m.id) ?? m.id;
  const give = (of: OpenVariable[], m: Message) => {
    const at = of[0].mapping.signalId;
    update((p) => givenSource(p, device, of, m.id));
    setStatus(`${list(of.map((x) => x.mapping.variable || 'A variable without a name'))} ${of.length === 1 ? 'is' : 'are'} from ${from(m)}. Undo takes it back.`, (p) => of.every((x) => !p.mappings.includes(x.mapping)));
    // The button is gone, and the variable is in another row now.
    requestAnimationFrame(() => page.current?.querySelector<HTMLElement>(`tr[data-message~="${m.id}"][data-signal="${at}"] [data-col="fsw"]`)?.focus());
  };

  const counted: Waiting[] = waiting.filter((x) => x.lru === device);
  const grid = (listed: GridRow[], { grouped, onProperties }: { grouped: boolean; onProperties?: () => void }) => (
    <BindingsGrid
      device={device} rows={listed} grouped={grouped} columns={columns} cellOf={cellOf} marks={columnMarks(configuration, lru?.uid ?? device)}
      openCount={(c) => ({
        toName: endpointCountAt(project, c.target, lru?.uid ?? device, configuration?.id)?.open,
        unbound: (run ? c.target === run.target : c.needed) ? rows.filter((r) => cellOf(r, c).state === 'needed').length : undefined,
        waiting: counted.filter((x) => targetOf(x.record) === c.target && (c.key !== SIMULATION.key)).length,
      })}
      notice={(r) => { const own = waitingAt.get(r.value)!; return own.length > 0 && <WaitingNames project={project} waiting={own} onAct={actOnNames} passed />; }}
      onNoPath={noPath}
      read={(r, c, f) => c.read(project, r, f)}
      chosen={chosen} onChoose={setChosen}
      onCommit={enter}
      onPasteColumn={pasteColumn}
      refusalOf={(r, c, v) => enterCell(project, all, r, c, v).refused}
      onProperties={onProperties}
    />
  );
  /** What the last entry did, or why it was not taken, below the grid. */
  const said = (listed: GridRow[]): ReactNode => (
    <>
      {bound && <p className="bd-bound" role="status">{bound}</p>}
      {refused && listed.some((r) => r.key === refused.row) && (
        <p className="bd-bound bd-no" role="alert">{refused.text} {refused.message !== undefined && <Go to="routing" param={refused.message}>Make a path on Routing</Go>}</p>
      )}
    </>
  );
  /** The inspector shows the cell of a target: that of flight software while the signal or role of a row is chosen. */
  const inspector = (listed: GridRow[]) => {
    const row = listed.find((r) => r.key === chosen?.row);
    const column = columns.find((c) => c.key === chosen?.col) ?? columns[0] ?? all.find((c) => c.key === FLIGHT_SOFTWARE.key)!;
    const node = row ? (
      <BindingInspector
        project={project} row={row} column={column} cell={cellOf(row, column)} simulationShown={columns.some((c) => c.key === SIMULATION.key)}
        waiting={waitingAt.get(row.value) ?? []} onAct={actOnNames}
        onCommit={commit}
        refusalOf={refusalOf}
        onLeave={() => { cellNode({ row: row.key, col: column.key })?.focus(); }}
        onGive={(cell, m) => give([cell.open!], m)}
      />
    ) : <p className="muted">Select a cell to see its name and its path.</p>;
    return { row, column, node };
  };

  return {
    project, all, columns, hidden, setHidden, configuration, resolved, run, cellOf, waiting, waitingAt,
    chosen, setChosen, kept, setKept, setToShow, drawer, setDrawer, status, setStatus, statusAt, drafts, page, cellNode,
    actOnNames, give, from, grid, said, inspector, picker,
  };
}
