import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { mappingFor } from '../lib/sources';
import { withVariables, type VariableWrite } from '../lib/softwareCsv';
import type { SignalPath } from '../lib/bindings/paths';
import { AddButtons } from '../components/AddButtons';
import type { ScreenProps } from '../App';
import { AddSignal } from '../components/addSignal/AddSignal';
import { ChangeRate } from '../components/changeRate/ChangeRate';
import { CatalogueToolbar, GroupRows, SortHeader } from '../components/CatalogueControls';
import { Unlisted } from '../components/inspector/parts';
import { rowProps, useRows } from '../components/inspector/rows';
import { NewSignal } from '../components/NewSignal';
import { SignalEditor } from '../components/logical/SignalEditor';
import { FastestChange } from '../components/logical/FastestChange';
import { ValidityPanel } from '../components/logical/ValidityPanel';
import { FramePlace } from '../components/frame/FramePlace';
import { Hint } from '../components/Hint';
import { RichText } from '../components/RichText';
import { ChipGroup, Columns, Id, KeyValue, Lede, Page, Panel, Stat } from '../components/ui';
import { FILES } from '../lib/files';
import { HINTS } from '../lib/hints';
import { ADD_SIGNAL, beginDraft, currentDraft } from '../lib/addSignalSession';
import { beginRate, CHANGE_RATE } from '../lib/changeRateSession';
import { addSignal, isNumeric, nextSignalId } from '../lib/newSignal';
import { Go, navigate, select } from '../lib/router';
import { plural } from '../lib/routing';
import {
  DEFAULT_VIEW, arrange, catalogueRows, groupOrder, isIncomplete, scaling, signalTrace, userOf, whyFound,
  type CatalogueRow, type GroupKey, type Implementation, type SignalTrace, type SortKey, type StatusFilter, type View,
  byWords,
} from '../lib/signalCatalogue';
import { carriedBy } from '../lib/signalPlaces';
import { ownUnit } from '../lib/softwareUnit';
import { calledWithSource, messageText, messageTexts } from '../lib/sources';
import { SignalSources } from '../components/SignalSources';
import { useView } from '../lib/useView';
import { shade } from '../lib/shade';
import { useProject } from '../model/store';
import { fillMappings, heldBack, missingMappings, suggestFor } from '../lib/suggestMappings';
import { AnalogImplementation } from '../components/analog/AnalogImplementation';
import { AnalogTerms } from '../components/analog/AnalogDelayDetail';
import { DelayTable } from '../components/DelayTable';
import { receiverDelays } from '../lib/endToEndDelay';
import { analogOf, pathsOf, untimedOf } from '../lib/shared';
import { hasDelay } from '../lib/endToEndDelay';
import { DelayOutcome } from '../components/timing/Status';
import { signalRequirements } from '../lib/requirements';
import { endToEnd, type Stage, type StageState } from '../lib/endToEnd';
import { leaving } from '../lib/openEdits';
import type { Project, Signal, SoftwareMapping } from '../model/types';
import { pathOf } from '../lib/bindings/data';
import './signals/signals.css';
import { useChanged, useUnapplied } from '../components/Unapplied';
import { Editing } from '../components/readOnly/Editing';

const num = (v: number | undefined, unit: string) => (v === undefined ? undefined : `${v} ${unit}`);
const rate = (s: Signal) => (s.onChange ? 'On change' : num(s.rateHz, 'Hz'));

const GROUPS: { value: GroupKey; label: string }[] = [
  { value: 'subsystem', label: 'Subsystem' },
  { value: 'publisher', label: 'Publishing LRU' },
  { value: 'bus', label: 'Bus' },
  { value: 'type', label: 'Type' },
  { value: 'status', label: 'Status' },
  { value: 'none', label: 'No grouping' },
];

const COLUMNS: { key: SortKey; label: string; width: string }[] = [
  { key: 'name', label: 'Signal', width: '21%' },
  { key: 'type', label: 'Type', width: '8%' },
  { key: 'rate', label: 'Rate', width: '7%' },
  { key: 'latency', label: 'Specified delay', width: '7%' },
  { key: 'usedBy', label: 'Used by', width: '15%' },
  { key: 'buses', label: 'On bus', width: '12%' },
  { key: 'chain', label: 'Completeness', width: '19%' },
  { key: 'problems', label: 'Problems', width: '11%' },
];

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'current', label: 'Current' }, { value: 'problems', label: 'With problems' }, { value: 'incomplete', label: 'Incomplete' },
  { value: 'unused', label: 'Unused' }, { value: 'retired', label: 'Retired' },
];
const countOf = (rows: CatalogueRow[], status: StatusFilter) => rows.filter((r) =>
  status === 'all' || (status === 'problems' ? r.problems.length > 0 : status === 'incomplete' ? isIncomplete(r) : r.status.toLowerCase() === status)).length;
/** A signal in two groups has two rows. */
const placeOf = (group: string, r: CatalogueRow) => `${group}|${r.signal.id}`;

/** The catalogue, or one signal in detail when the address names it. */
export function Signals({ param, target }: ScreenProps) {
  const { project } = useProject();
  // A draft put back after the workbench was closed brings the view it was begun from.
  const [view, setView] = useView<View>('signals', currentDraft()?.view ?? DEFAULT_VIEW);
  // A link to the signals in no message sets the filter, and leaves it to be changed.
  useEffect(() => { if (target?.show === 'unused') setView({ ...DEFAULT_VIEW, status: 'unused' }); }, [target]);
  const rows = useMemo(() => catalogueRows(project), [project]);
  const trace = param ? signalTrace(project, param) : undefined;

  if (param === ADD_SIGNAL) return <AddSignal target={target} />;
  if (param === CHANGE_RATE) return <ChangeRate target={target} />;
  if (param) {
    return trace ? (
      <SignalDetail key={trace.signal.id} trace={trace} />
    ) : (
      <Page>
        <Panel title="No such signal"><p className="muted">No signal has the ID {param}.</p></Panel>
      </Page>
    );
  }
  return <Catalogue rows={rows} view={view} setView={setView} selected={target?.signal} />;
}

function Catalogue({ rows, view, setView, selected }: { rows: CatalogueRow[]; view: View; setView: (v: View) => void; selected?: string }) {
  const { project, update, opening, source } = useProject();
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  // Choosing a row draws this again, so whatever takes a look at every signal is kept.
  const unnamed = useMemo(() => missingMappings(project), [project]);
  const held = useMemo(() => heldBack(project), [project]);
  const groups = useMemo(() => arrange(rows, view, groupOrder(project, view.group)), [rows, view, project]);
  const places = useMemo(() => groups.flatMap((g) => g.rows.map((r) => [placeOf(g.title, r), r.signal.id] as const)), [groups]);
  const shown = useMemo(() => new Set(places.map(([, id]) => id)).size, [places]);
  const { list, tab } = useRows({ screen: 'signals', selected, places, onSelect: useCallback((id: string | undefined) => select(id === undefined ? undefined : { signal: id }), []) });
  const counts = useMemo(() => Object.fromEntries(STATUSES.map((x) => [x.value, countOf(rows, x.value)])), [rows]);
  const sortBy = (key: SortKey) => setView({ ...view, sort: key, descending: view.sort === key ? !view.descending : false });

  return (
    <Page>
      <div className="page-head">
        <div>
          <h1>Signal catalogue</h1>
          <Lede screen="Signal catalogue" text="Every signal, defined once and shared by every message, bus and LRU that uses it. Once committed, a specification is fixed, and changing it creates a new signal and retires the old one. Select a row to see its properties beside the list, or open a signal by its name." />
        </div>
        <div className="row">
<Editing>          <button
            type="button" className="btn" disabled={unnamed === 0}
            title={unnamed === 0 ? 'Every LRU has a software variable and a simulation signal for every signal it handles' : 'Proposes a name wherever one is missing. Existing names are kept. Review, then Save.'}
            onClick={() => update((p) => fillMappings(p))}
          >
            {unnamed === 0 ? 'Software names complete' : `Fill ${unnamed} missing software names`}
          </button></Editing>
          <Go to="requirements" className="btn">Generated requirements</Go>
          <Go to="baselines" param={FILES} className="btn">Import and export</Go>
          <Editing><AddButtons
            what="signal" full="Its definition, message, route and place in a frame, step by step" quick="Only its definition, without a message or a bus"
            open={adding} quickRef={addButton} onQuick={() => leaving(() => setAdding(!adding), 'signal')}
            onFull={() => beginDraft(project, { opening, folder: source.folder }, { screen: 'signals' }, { view })}
          /></Editing>
        </div>
      </div>
      {held && <p className="callout warn">{held}</p>}
      <Editing>{adding && (
        <NewSignal
          project={project}
          onCancel={() => { setAdding(false); addButton.current?.focus(); }}
          onCreate={(form) => {
            const id = nextSignalId(project);
            update((p) => addSignal(p, form));
            setAdding(false);
            navigate('signals', id);
          }}
        />
      )}</Editing>
      <Panel title="Signals" note={shown === rows.length ? plural(rows.length, 'signal') : `${shown} of ${plural(rows.length, 'signal')}`}>
        <CatalogueToolbar
          search={view.search} placeholder="Name, ID, unit, message, LRU, bus or software variable" onSearch={(search) => setView({ ...view, search })}
          groups={GROUPS} group={view.group} onGroup={(group) => setView({ ...view, group })}
        >
          <ChipGroup label="Show" options={STATUSES.map((x) => ({ value: x.value, label: `${x.label} ${counts[x.value]}` }))} value={view.status} onChange={(status) => setView({ ...view, status })} />
        </CatalogueToolbar>
        {selected !== undefined && <Unlisted what="signal" selected={selected} places={places} known={rows.some((r) => r.signal.id === selected)} onShow={() => setView({ ...view, search: '', status: 'all' })} />}
        <div className="scroll-x" data-scroll="signals">
          <table className="t" style={{ minWidth: 1040 }} {...list}>
            <thead>
              <tr>
                {COLUMNS.map((c) => <SortHeader key={c.key} label={c.label} width={c.width} active={view.sort === c.key} descending={view.descending} onSort={() => sortBy(c.key)} />)}
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 && (
                <tr><td colSpan={COLUMNS.length} className="muted">{rows.length === 0 ? 'No signals yet.' : <>No signals match. <button type="button" className="sig-link" onClick={() => setView({ ...view, search: '', status: 'all' })}>Clear the search and filter</button></>}</td></tr>
              )}
              {groups.map((g) => (
                <GroupRows key={g.title || 'all'} title={g.title} count={g.rows.length} span={COLUMNS.length}>{g.rows.map((r) => { const place = placeOf(g.title, r); return <SignalRow key={r.signal.id} row={r} why={whyFound(r, view.search)} place={place} selected={r.signal.id === selected} tab={place === tab} />; })}</GroupRows>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </Page>
  );
}

/** Memoized, so that choosing a row draws two of them and not every one. */
const SignalRow = memo(function SignalRow({ row: r, why, place, selected, tab }: { row: CatalogueRow; why?: string; place: string; selected: boolean; tab: boolean }) {
  const s = r.signal;
  return (
    <tr {...rowProps(s.id, place, selected, tab)}>
      <th scope="row">
        <button type="button" className={'sig-link' + (r.status === 'Retired' ? ' retired' : '')} onClick={() => navigate('signals', s.id)}>{s.name}</button>
        <div><Id>{s.id}</Id></div>
        {why && <div className="muted" style={{ overflowWrap: 'anywhere' }}>{why}</div>}
      </th>
      <td>{s.type}{s.unit ? <span className="muted"> · {s.unit}</span> : null}</td>
      <td>{rate(s) ?? <span className="muted">—</span>}</td>
      <td>{num(s.latencyMs, 'ms') ?? <span className="muted">—</span>}</td>
      <td>
        {r.status === 'Retired' ? <span className="warn">Retired, see {s.retiredBy!.replace(/^ICD-SIG-/, '')}</span>
          : r.messages.length ? r.usedBy.join(', ') : <span className="muted">Not used</span>}
      </td>
      <td>{r.buses.length ? r.buses.join(', ') : <span className="muted">—</span>}</td>
      <td><ChainMarks stages={r.chain} /></td>
      <td>{r.problems.length ? <span className="error" title={r.problems.join('\n')}>{plural(r.problems.length, 'problem')}</span> : r.status === 'Current' ? <span className="ok">None</span> : <span className="muted">—</span>}</td>
    </tr>
  );
});

const STATE_WORD: Record<StageState, string> = { complete: 'complete', partial: 'partly done', missing: 'missing', na: 'not applicable' };
const STATE_MARK: Record<StageState, string> = { complete: '✓', partial: '◐', missing: '✕', na: '–' };

/** The five stages as compact marks, for a catalogue row. */
function ChainMarks({ stages }: { stages: Stage[] }) {
  return (
    <span className="sig-marks">
      {stages.map((x) => (
        <span
          key={x.key} className={'sig-mark ' + x.state}
          title={`${x.label}: ${STATE_WORD[x.state]}${x.gaps.length ? '\n' + x.gaps.join('\n') : ''}`}
          aria-label={`${x.label} ${STATE_WORD[x.state]}`}
        >
          {x.short}
        </span>
      ))}
    </span>
  );
}

/** The signal's chain from definition to simulation, with what is missing at each stage. */
function EndToEnd({ stages }: { stages: Stage[] }) {
  if (stages.every((x) => x.state === 'na')) return null;
  const done = stages.filter((x) => x.state === 'complete').length;
  return (
    <Panel title="Completeness" note={done === stages.length ? 'Complete' : `${done} of ${stages.length} stages complete`}>
      <ol className="sig-stages">
        {stages.map((x) => (
          <li key={x.key} className={'sig-stage ' + x.state}>
            <div className="sig-stage-head">
              <span className="sig-stage-mark" aria-hidden="true">{STATE_MARK[x.state]}</span>
              <strong>{x.label}</strong>
            </div>
            <div className="sig-stage-state">{x.state === 'complete' ? 'Complete' : `${x.done} of ${x.total} · ${STATE_WORD[x.state]}`}</div>
            {x.gaps.length > 0 && <ul>{x.gaps.map((g) => <li key={g}>{g}</li>)}</ul>}
            {x.fix && <Go to={x.fix.screen} param={x.fix.param}>{x.fix.label}</Go>}
          </li>
        ))}
      </ol>
      <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
        Software variables and simulation signals are set per LRU, so two LRUs that handle this signal each have their own. Map them in the table below.
      </p>
    </Panel>
  );
}

function SignalDetail({ trace }: { trace: SignalTrace }) {
  const { project, opening, source } = useProject();
  const s = trace.signal;
  const real = trace.implementations.filter((i) => !i.realization.example);
  const examples = trace.implementations.filter((i) => i.realization.example);
  const tone = trace.status === 'Current' ? 'ok' : 'warn';
  const prev = s.replaces ? project.signals.find((x) => x.id === s.replaces) : undefined;
  const next = s.retiredBy ? project.signals.find((x) => x.id === s.retiredBy) : undefined;
  const delays = receiverDelays(pathsOf(project).filter((t) => t.signal.id === s.id));
  const analog = analogOf(project).filter((x) => x.signal.id === s.id).flatMap((x) => x.results);
  const reqs = signalRequirements(project, s.id, trace);
  const sources = useMemo(() => carriedBy(project, s).filter((c) => c.source !== undefined), [project, s]);
  const spec = (x: Signal) => [x.resolution, x.unit].filter(Boolean).join(' ') || x.type;

  return (
    <Page>
      <div>
        <p className="mono muted" style={{ marginBottom: 6 }}>{s.id}</p>
        <div className="page-head">
          <div>
            <h1>{s.name}</h1>
            <p className="lede">
              {trace.status === 'Retired' ? <>Retired. Replaced by <Go to="signals" param={s.retiredBy}>{s.retiredBy}</Go>.</>
                : trace.status === 'Unused' ? 'Defined in the catalogue but not carried by any message yet.'
                : `Carried by ${plural(messageTexts(project, trace.messages).length, 'message')}${sources.length ? ` from ${plural(sources.length, 'source')}` : ''} on ${plural(new Set(real.map((i) => i.bus.name)).size, 'bus', 'buses')}.`}
            </p>
          </div>
          <div className="row" style={{ gap: 28 }}>
            <Stat label="Type" value={s.unit ? `${s.type} · ${s.unit}` : s.type} />
            <Stat label="Functional range" value={s.range ?? 'Not set'} tone={s.range ? undefined : 'warn'} />
            <Stat label="Resolution" value={s.resolution ?? '—'} />
            {s.accuracy !== undefined && <Stat label="Accuracy" value={`±${s.accuracy}${s.unit ? ` ${s.unit}` : ''}`} />}
            <Stat label="Update rate" value={rate(s) ?? '—'} />
            <Stat label="Specified delay" value={num(s.latencyMs, 'ms') ?? '—'} />
            <Stat label="End-to-end limit" value={num(s.endToEndMs, 'ms') ?? '—'} />
            <Stat label="Status" value={trace.status} tone={tone} />
          </div>
        </div>
        <div className="row" style={{ marginTop: 10, fontSize: 13 }}>
          <Editing>{!s.retiredBy && <button type="button" className="btn" onClick={() => beginRate(project, { opening, folder: source.folder }, { screen: 'signals', param: s.id }, { signal: s.id })}>Change rate step by step</button>}</Editing>
          {reqs.length > 0 && <Go to="requirements" param={s.id}>{reqs.length} generated requirements{reqs.some((r) => r.tbd) ? `, ${reqs.filter((r) => r.tbd).length} incomplete` : ''}</Go>}
        </div>
      </div>

      {trace.problems.length > 0 && (
        <div className="callout error" role="status">
          <strong>{plural(trace.problems.length, 'open problem')}</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{trace.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <SignalEditor signal={s} />

      <Columns
        main={
          <>
            <EndToEnd stages={endToEnd(project, trace)} />
            {sources.length > 0 && <SignalSources signal={s} sources={sources} />}
            <Description signal={s} />
            <SoftwareVariables trace={trace} />
            {delays.length > 0 && (
              <Panel title="End-to-end delay" note="Nominal / slowest, to each receiving LRU">
                <DelayTable rows={delays} showSignal={false} />
                <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>Equations and assumptions are on the <Go to="timing" param={s.id}>Timing</Go> screen.</p>
              </Panel>
            )}
            {analog.map((r) => (
              <Panel key={`${r.channel.id}/${r.receiver}`} title={`Analog delay to ${r.receiver}`} note={`On ${r.item.bus.name}`}>
                <AnalogTerms result={r} />
              </Panel>
            ))}
            <Panel title="Where it is implemented" note={real.length ? `${plural(real.length, 'place')} on the physical layer` : undefined}>
              {real.length === 0 && <p className="muted">This signal is not on any bus. Add it to a message, then put that message on a bus.</p>}
              {real.map((i) => <ImplementationCard key={i.realization.id} impl={i} signal={s} />)}
            </Panel>
            {examples.length > 0 && (
              <Panel title="Example layouts" note="For illustration; not part of the design">
                {examples.map((i) => <ImplementationCard key={i.realization.id} impl={i} signal={s} />)}
              </Panel>
            )}
            {s.enumValues && (
              <Panel title="Enum values">
                <div className="scroll-x">
                  <table className="t" style={{ minWidth: 480 }}>
                    <thead><tr><th scope="col" style={{ width: '20%' }}>Raw value</th><th scope="col" style={{ width: '25%' }}>Name</th><th scope="col">Meaning</th></tr></thead>
                    <tbody>
                      {s.enumValues.map((e) => (
                        <tr key={e.value}>
                          <th scope="row"><span className="mono">{e.value}</span></th>
                          <td>{e.reserved ? <span className="muted">{e.name}</span> : e.name}</td>
                          <td>{e.meaning}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </>
        }
        aside={
          <>
            <Panel title="Specification" hint={HINTS.specification}>
              <KeyValue rows={[
                ['ID', <span className="mono">{s.id}</span>],
                ['Type', s.type],
                ['Unit', s.unit ?? '—'],
                ['Functional range', s.range],
                ['Resolution', s.resolution ?? '—'],
                ['Accuracy', s.accuracy === undefined ? '—' : `±${s.accuracy}${s.unit ? ` ${s.unit}` : ''}`],
                ['Update rate', rate(s) ?? '—'],
                ['Specified delay', num(s.latencyMs, 'ms') ?? '—'],
                ['End-to-end limit', num(s.endToEndMs, 'ms') ?? 'Not set'],
                ['Bandwidth', num(s.bandwidthHz, 'Hz') ?? '—'],
                ...(isNumeric(s.type) ? [['Fastest change', <FastestChange signal={s} />] as [string, ReactNode]] : []),
                ...(s.requirements?.length ? [['Requirements', s.requirements.map((r) => [r.id, r.title].filter(Boolean).join(' ')).join(', ')] as [string, ReactNode]] : []),
              ]} />
            </Panel>
            <Panel title="Logical layer">
              {trace.messages.length === 0 ? <p className="muted">Not in any message.</p> : (
                <KeyValue rows={trace.messages.map((m): [string, ReactNode] => [
                  project.subsystems.find((x) => x.id === m.subsystemId)?.name ?? 'No subsystem',
                  <Go to="messages" param={m.id}>{messageText(project, m)}</Go>,
                ])} />
              )}
              {trace.messages.some((m) => m.requirements.length > 0) && (
                <p className="mono muted" style={{ marginTop: 10 }}>{[...new Set(trace.messages.flatMap((m) => m.requirements.map((r) => r.id)))].join(' · ')}</p>
              )}
            </Panel>
            <ValidityPanel signal={s} />
            {(prev || next) && (
              <Panel title="Lineage">
                <KeyValue rows={[
                  ...(prev ? [[prev.id, <Go to="signals" param={prev.id}>{spec(prev)}, retired</Go>] as [string, ReactNode]] : []),
                  [s.id, <span className={next ? undefined : 'ok'}>{spec(s)}, {next ? 'retired' : 'current'}</span>],
                  ...(next ? [[next.id, <Go to="signals" param={next.id}>{spec(next)}, current</Go>] as [string, ReactNode]] : []),
                ]} />
              </Panel>
            )}
          </>
        }
      />
    </Page>
  );
}

type MapField = 'variable' | 'type' | 'requirement' | 'simulation';
const MAP_FIELDS: { key: MapField; label: string }[] = [
  { key: 'variable', label: 'Software variable' }, { key: 'type', label: 'Type' },
  { key: 'requirement', label: 'Requirement' }, { key: 'simulation', label: 'Simulation signal' },
];

/**
 * Every device that publishes or receives the signal, with the software
 * variable that realizes it and the simulation signal that stands in for it.
 * Variables can be mapped to the signal here, for all devices at once.
 */
function SoftwareVariables({ trace }: { trace: SignalTrace }) {
  const { update } = useProject();
  const s = trace.signal;
  type Draft = Record<string, Record<MapField, string>>;
  /** An LRU that has the signal from several sources has a row, and a variable, for each. */
  const rowOf = (x: Pick<SoftwareMapping, 'device' | 'subscriptionId'> & { path?: SignalPath }) => JSON.stringify([x.device, x.subscriptionId ?? '', x.path?.key ?? '']);
  /** A path with a variable of its own has a row too. */
  const uses = trace.byPath;
  /** The row a stored mapping is shown in. One that names no source is in the row that has it. */
  const shownIn = new Map(uses.flatMap((u) => (u.mapping && !u.path ? [[u.mapping, rowOf(u)] as const] : [])));
  const [draft, setDraft] = useState<Draft>();
  useUnapplied('software', 'Software names', useChanged(draft));
  /** What Suggest names did, until the boxes change again. */
  const [said, setSaid] = useState('');
  const edit = (next: Draft | undefined) => { setDraft(next); setSaid(''); };
  const start = () =>
    edit(Object.fromEntries(uses.map((u) => [rowOf(u), {
      variable: u.mapping?.variable ?? '', type: u.mapping?.type ?? '', requirement: u.mapping?.requirement ?? '', simulation: u.mapping?.simulation ?? '',
    }])));
  /** The project as it would be with what is in the boxes. */
  const withBoxes = (p: Project, boxes: Draft): Project => {
    const others = p.mappings.filter((m) => !(m.signalId === s.id && (shownIn.get(m) ?? (m.frameId === undefined ? rowOf(m) : '')) in boxes));
    const mine = uses.flatMap((u): SoftwareMapping[] => {
      const d = boxes[rowOf(u)];
      if (!d || u.path) return [];
      const v = { variable: d.variable.trim(), type: d.type.trim(), requirement: d.requirement.trim(), simulation: d.simulation.trim() };
      if (!v.variable && !v.type && !v.requirement && !v.simulation) return [];
      const { simulation, ...rest } = v;
      // A path is of one source, and is kept with it.
      const source = u.mapping?.frameId === undefined ? u.subscriptionId : u.mapping.subscriptionId;
      return [{ device: u.device, signalId: s.id, ...rest, ...(u.mapping?.unit ? { unit: u.mapping.unit } : {}), ...(simulation ? { simulation } : {}), ...(source === undefined ? {} : { subscriptionId: source }), ...pathOf(u.mapping) }];
    });
    // A row of one path writes there, and only what was changed in its boxes.
    const byPath = uses.flatMap((u): VariableWrite[] => {
      const d = boxes[rowOf(u)];
      if (!d || !u.path) return [];
      const change = Object.fromEntries(MAP_FIELDS.filter(({ key }) => d[key].trim() !== (u.mapping?.[key] ?? '')).map(({ key }) => [key, d[key].trim()]));
      return Object.keys(change).length ? [{ device: u.device, signalId: s.id, path: u.path, had: mappingFor(p, u.path), change }] : [];
    });
    return withVariables({ ...p, mappings: [...others, ...mine] }, byPath);
  };
  const save = () => {
    if (!draft) return;
    update((p) => withBoxes(p, draft));
    edit(undefined);
  };
  const { project } = useProject();
  const suggest = () => {
    if (!draft) return;
    const next = { ...draft };
    let filled = 0;
    // Asked with the boxes as they are now, so that a name just typed is followed and one just cleared does not come back.
    for (const g of suggestFor(withBoxes(project, draft), s.id)) {
      const d = next[rowOf(g)];
      if (!d) continue;
      const empty = (['variable', 'type', 'simulation'] as const).filter((k) => !d[k].trim() && g[k]);
      filled += empty.length;
      next[rowOf(g)] = { ...d, ...Object.fromEntries(empty.map((k) => [k, g[k]])) };
    }
    setDraft(next);
    setSaid(filled ? `Filled ${plural(filled, 'box', 'boxes')}. Not stored until you press Apply.`
      : s.retiredBy ? 'Nothing filled. No names are suggested for a retired signal.' : 'Nothing to fill. Every box it can fill has text.');
  };
  const mapped = uses.filter((u) => u.mapping?.variable).length;
  const cell = (value: string | undefined, missing: ReactNode) => (value ? <span className="mono">{value}</span> : missing);

  return (
    <Editing>
    <Panel
      title="Software variables"
      note={!uses.length ? undefined : uses.some((u) => u.path) ? `${mapped} of ${plural(uses.length, 'path')} with a variable` : `${mapped} of ${plural(uses.length, uses.some((u) => u.source !== undefined) ? 'row' : 'LRU')} mapped`}
      actions={uses.length > 0 && !draft ? <Editing><button type="button" className="btn" onClick={start}>Map variables</button></Editing> : undefined}
    >
      {uses.length === 0 ? <p className="muted">No LRU publishes or receives this signal yet. Route its message to an LRU first.</p> : (
        <div className="scroll-x">
          <table className="t" style={{ minWidth: 820 }}>
            <thead>
              <tr>
                <th scope="col" style={{ width: '12%' }}>LRU</th><th scope="col" style={{ width: '16%' }}>Role</th>
                {MAP_FIELDS.map((f) => <th key={f.key} scope="col" style={{ width: '18%' }}>{f.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {uses.map((u) => (
                <tr key={rowOf(u)}>
                  <th scope="row"><Go to="devices" param={u.device}>{u.device}</Go>{u.source !== undefined && <div className="muted">from {u.source}</div>}{u.path && <div className="muted">by {byWords(u.path)}</div>}</th>
                  <td>{u.roles.join(', ')}<div className="muted">{(u.messages.length > 1 ? messageTexts(project, u.messages) : u.messages.map((m) => m.name)).join(', ')}</div></td>
                  {draft ? MAP_FIELDS.map((f) => (
                    <td key={f.key}>
                      <input
                        className="mono" style={{ width: '100%', padding: '4px 6px' }}
                        aria-label={`${f.label} for ${s.name} in ${userOf(u)}`}
                        value={draft[rowOf(u)]?.[f.key] ?? ''}
                        onChange={(e) => edit({ ...draft, [rowOf(u)]: { ...draft[rowOf(u)], [f.key]: e.target.value } })}
                      />
                    </td>
                  )) : (
                    <>
                      <td>
                        <Go to="software" param={`${u.device}~${s.id}`} target={u.path ? { message: u.path.messageId } : u.source === undefined ? undefined : { message: u.messages[0].id }} title={`Open ${u.device} signal bindings at ${s.name}`}>
                          {u.mapping?.variable ? <span className="mono">{u.mapping.variable}</span> : 'Not mapped'}
                        </Go>
                      </td>
                      <td>{cell([u.mapping?.type, ownUnit(s, u.mapping)].filter(Boolean).join(', '), <span className="muted">—</span>)}</td>
                      <td>{cell(u.mapping?.requirement, <span className="muted">—</span>)}</td>
                      <td>{cell(u.mapping?.simulation, <span className="warn">Not set</span>)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn primary" onClick={save}>Apply</button>
          <button type="button" className="btn" onClick={() => edit(undefined)}>Cancel</button>
          <span className="with-hint"><button type="button" className="btn" onClick={suggest}>Suggest names</button><Hint of={HINTS.suggestNames} /></span>
          <span className="muted" style={{ fontSize: 13 }}>Suggest names fills empty boxes only. Clear every box in a row to unmap that LRU.</span>
          <span role="status" className="secondary" style={{ fontSize: 13 }}>{said}</span>
          {heldBack(project, [s.id]) && <span className="warn" style={{ fontSize: 13 }}>{heldBack(project, [s.id])}</span>}
        </div>
      )}
    </Panel>
    </Editing>
  );
}

/** What the signal is, in words and equations, with an editor that previews as you type. */
function Description({ signal }: { signal: Signal }) {
  const { update } = useProject();
  const [draft, setDraft] = useState<string>();
  useUnapplied('description', 'Description', useChanged(draft));
  const editing = draft !== undefined;
  const save = () => {
    const text = (draft ?? '').trim();
    update((p) => ({
      ...p,
      signals: p.signals.map((x) => {
        if (x.id !== signal.id) return x;
        const { description: _old, ...rest } = x;
        return text ? { ...rest, description: text } : rest;
      }),
    }));
    setDraft(undefined);
  };

  return (
    <Editing>
    <Panel
      title="Description"
      note={editing ? undefined : 'What the signal is'}
      actions={editing ? undefined : <button type="button" className="btn" onClick={() => setDraft(signal.description ?? '')}>{signal.description ? 'Edit' : 'Add a description'}</button>}
    >
      {!editing && (signal.description ? <RichText source={signal.description} /> : <p className="warn">Not set</p>)}
      {editing && (
        <div className="stack">
          <label className="field">
            <span>Description of {signal.name}</span>
            <textarea className="mono" rows={8} value={draft} autoFocus spellCheck onChange={(e) => setDraft(e.target.value)} aria-describedby="sig-desc-help" />
          </label>
          <p id="sig-desc-help" className="muted" style={{ fontSize: 13 }}>
            Plain text with LaTeX. Use <span className="mono">$q_c$</span> for maths in a sentence and <span className="mono">$$V = \sqrt{'{x}'}$$</span> for an equation on its own line. Leave a blank line between paragraphs. Editing the description does not create a new signal.
          </p>
          <div>
            <div className="stat"><span className="label">Preview</span></div>
            <div style={{ marginTop: 6, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 4, minHeight: 44 }} aria-live="polite">
              {draft!.trim() ? <RichText source={draft!} /> : <span className="muted">Nothing to show yet.</span>}
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn primary" onClick={save}>Apply</button>
            <button type="button" className="btn" onClick={() => setDraft(undefined)}>Cancel</button>
          </div>
        </div>
      )}
    </Panel>
    </Editing>
  );
}

/** One realization: the path from publisher to receivers, and the encoding on the wire. */
function ImplementationCard({ impl, signal }: { impl: Implementation; signal: Signal }) {
  return impl.channel ? <AnalogImplementation impl={impl} channel={impl.channel} signal={signal} /> : <FrameImplementation impl={impl} signal={signal} />;
}

function FrameImplementation({ impl, signal }: { impl: Implementation; signal: Signal }) {
  const { bus, realization: r, publishers } = impl;
  const variable = (v: string | undefined) => (v ? <span className="mono">{v}</span> : <span className="warn">Not mapped</span>);
  const sent = impl.sentHz === undefined ? undefined
    : impl.rateOk === false ? <span className="error">{impl.sentHz} Hz, slower than the {signal.rateHz} Hz needed</span>
    : signal.rateHz !== undefined && impl.sentHz > signal.rateHz ? `${impl.sentHz} Hz, ${impl.sentHz / signal.rateHz}× the ${signal.rateHz} Hz needed`
    : `${impl.sentHz} Hz`;
  const { project } = useProject();
  const t = impl.timing;
  const open = t ? undefined : untimedOf(project).find((x) => x.signal.id === signal.id && x.frame.id === impl.frame?.id)?.reason;

  return (
    <article className="sig-impl">
      <div className="sig-impl-head">
        <span className="dot" style={{ background: shade(bus.color) }} aria-hidden="true" />
        <h3><Go to="buses" param={bus.name}>{bus.name}</Go></h3>
        {impl.source !== undefined && <span>from {impl.source}</span>}
        <span className="secondary">{bus.kind}</span>
        <span className="mono muted">{r.example ? 'Example layout' : r.id}</span>
      </div>

      <div className="sig-chain">
        <div className="sig-node">
          <div className="label">{publishers.length > 1 ? 'Publishers' : 'Publisher'}</div>
          {publishers.length ? publishers.map((e) => <Fragment key={e.device}><Go to="devices" param={e.device}>{e.device}</Go>{e.port ? <span className="muted"> · {e.port}</span> : null}<div>{variable(e.variable)}</div></Fragment>) : <span className="warn">None</span>}
          {publishers.length > 1 && <div className="error">It needs exactly one. Keep one on <Go to="routing" param={impl.message.id}>Routing</Go>.</div>}
        </div>
        <span className="sig-arrow" aria-hidden="true">→</span>
        <div className="sig-node">
          <div className="label">Message</div>
          <Go to="messages" param={impl.message.id}>{calledWithSource(project, impl.message)}</Go>
          <div className="mono muted">{impl.message.id}</div>
        </div>
        <span className="sig-arrow" aria-hidden="true">→</span>
        <div className="sig-node">
          <div className="label">On the wire</div>
          {impl.where ?? <span className="warn">Layout not defined</span>}
          <div className="muted">{sent ?? 'Rate not set'}</div>
        </div>
        <span className="sig-arrow" aria-hidden="true">→</span>
        <div className="sig-node">
          <div className="label">Receivers</div>
          {impl.receivers.length === 0 ? <span className={r.example ? 'muted' : 'warn'}>{r.example ? 'Not routed' : 'None on this bus'}</span> : impl.receivers.map((e) => (
            <div key={e.device}><Go to="devices" param={e.device}>{e.device}</Go>{e.port ? <span className="muted"> · {e.port}</span> : null}</div>
          ))}
        </div>
      </div>

      <div className="sig-grid">
        <KeyValue rows={[
          ['Position', impl.where],
          ['Size', impl.bits === undefined ? undefined : plural(impl.bits, 'bit')],
          ['Scaling', scaling(impl.code, signal.unit) ?? (impl.field ? 'None, sent as is' : undefined)],
          ['Encoding', impl.field?.detail],
        ]} />
        <KeyValue rows={[
          ['Sent at', sent],
          ['Slowest delay', open ? <span className="warn">Not worked out: {open}</span> : t ? <DelayOutcome outcome={t} /> : !hasDelay(signal) ? 'No specified delay' : r.example ? 'Not checked' : undefined],
          ...(publishers.length ? publishers : [undefined]).map((e): [string, ReactNode] => [
            publishers.length > 1 ? `Connector of ${e!.device}` : 'Publisher connector', e?.connector ? <Go to="connectors" param={e.device}>{e.device} {e.connector}</Go> : undefined,
          ]),
          ['Raw type in code', impl.code ? <span className="mono">{impl.code.raw}</span> : '—'],
        ]} />
      </div>

      {impl.frame && impl.layout && impl.field && (
        <FramePlace bus={bus} message={impl.message} realization={r} frame={impl.frame} layout={impl.layout} field={impl.field} signalId={signal.id} signalName={signal.name} />
      )}

      {impl.receivers.length > 0 && (
        <div className="scroll-x" style={{ marginTop: 12 }}>
          <table className="t" style={{ minWidth: 520 }}>
            <thead><tr><th scope="col">Receiver</th><th scope="col">Port</th><th scope="col">Connector</th><th scope="col">Software variable</th></tr></thead>
            <tbody>
              {impl.receivers.map((e) => (
                <tr key={e.device}>
                  <th scope="row"><Go to="devices" param={e.device}>{e.device}</Go></th>
                  <td>{e.port ?? '—'}</td>
                  <td>{e.connector ? <Go to="connectors" param={e.device}>{e.connector}</Go> : <span className="warn">No pins</span>}</td>
                  <td><Go to="software" param={`${e.device}~${signal.id}`} target={impl.source === undefined ? undefined : { message: impl.message.id }}>{e.variable ? <span className="mono">{e.variable}</span> : 'Not mapped'}</Go></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
