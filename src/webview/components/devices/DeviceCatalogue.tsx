import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react';
import type { Finding } from '../../lib/checks';
import { arrangeDevices, DEFAULT_DEVICE_VIEW, deviceRows, passes, type DeviceFilter, type DeviceGroup, type DeviceRow, type DeviceSort, type DeviceView } from '../../lib/deviceCatalogue';
import { Go, select, type Target } from '../../lib/router';
import { deviceById, plural } from '../../lib/routing';
import { calledWithSource } from '../../lib/sources';
import { AnalysisNote, useAnalysis } from '../../model/analysis';
import { useProject } from '../../model/store';
import type { Message } from '../../model/types';
import { CatalogueToolbar, GroupRows, SortHeader } from '../CatalogueControls';
import { Unlisted } from '../inspector/parts';
import { rowProps, useRows } from '../inspector/rows';
import { TypePanel, type TypeDraft } from '../interfaces/TypePanel';
import { ChipGroup, Panel } from '../ui';
import { useArrival } from '../useArrival';

const GROUPS: { value: DeviceGroup; label: string }[] = [{ value: 'none', label: 'No grouping' }, { value: 'type', label: 'LRU type' }, { value: 'bus', label: 'Bus' }];
const FILTERS: { value: DeviceFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'problems', label: 'With problems' }, { value: 'unsampled', label: 'No sampling rate' }, { value: 'unconnected', label: 'Not connected' },
];
const COLUMNS: { key: DeviceSort; label: string; width: string }[] = [
  { key: 'name', label: 'LRU', width: '20%' },
  { key: 'type', label: 'LRU type', width: '15%' },
  { key: 'buses', label: 'Buses', width: '19%' },
  { key: 'sends', label: 'Sends', width: '7%' },
  { key: 'receives', label: 'Receives', width: '8%' },
  { key: 'sampling', label: 'Sampling', width: '9%' },
  { key: 'mapped', label: 'Software mapped', width: '11%' },
  { key: 'problems', label: 'Problems', width: '11%' },
];
/** Buses named in a row. The rest are counted, so that one device does not take half the screen. */
const NAMED = 4;

/** Every device in one table, with the LRU types behind a button of the page. */
export function DeviceCatalogue({ view, onView, showTypes, typeId, arrived, selected: name }: {
  view: DeviceView; onView: (v: DeviceView) => void; showTypes: boolean;
  /** Type that opens for editing. */
  typeId?: string;
  /** The link that asked for the LRU types. */
  arrived?: Target;
  /** Name or permanent ID of the one whose properties are shown. */
  selected?: string;
}) {
  const { project } = useProject();
  const types = useArrival<HTMLDivElement>(arrived, !!arrived);
  const { results } = useAnalysis();
  const [draft, setDraft] = useState<TypeDraft | undefined>(() => { const type = project.deviceTypes?.find((t) => t.id === typeId); return type && { type }; });
  const rows = useMemo(() => deviceRows(project, results?.report.findings ?? []), [project, results]);
  // Typing stays quick with a long list: the box follows the keys and the list catches up.
  const search = useDeferredValue(view.search);
  const { filter, group, sort, descending } = view;
  const groups = useMemo(() => arrangeDevices(rows, { search, filter, group, sort, descending }, project.buses.map((b) => b.name)), [rows, search, filter, group, sort, descending, project]);
  const shown = useMemo(() => new Set(groups.flatMap((g) => g.rows)).size, [groups]);
  const filters = useMemo(() => FILTERS.map((f) => ({ value: f.value, label: f.value === 'problems' && !results ? f.label : `${f.label} ${rows.filter((r) => passes(r, f.value)).length}` })), [rows, results]);
  const selected = name && idOf(deviceById(project, name)?.uid, name);
  const places = useMemo(() => groups.flatMap((g) => g.rows.map(({ device: d }) => [`${g.title}|${idOf(d.uid, d.id)}`, idOf(d.uid, d.id)] as const)), [groups]);
  const { list, tab } = useRows({ screen: 'devices', selected, places, onSelect: useCallback((id: string | undefined) => select(id === undefined ? undefined : { device: id }), []) });
  const clear = () => onView({ ...view, search: DEFAULT_DEVICE_VIEW.search, filter: DEFAULT_DEVICE_VIEW.filter });
  const sortBy = (key: DeviceSort) => onView({ ...view, sort: key, descending: sort === key ? !descending : false });

  return (
    <>
      {showTypes && <div ref={types} tabIndex={-1}><TypePanel draft={draft} onDraft={setDraft} /></div>}
      <AnalysisNote />
      <Panel title="LRUs" note={<span aria-live="polite">{shown === rows.length ? plural(rows.length, 'LRU') : `${shown} of ${plural(rows.length, 'LRU')}`}</span>}>
        <CatalogueToolbar
          search={view.search} placeholder="Name, title, subsystem, type, part number, bus, message or ID" onSearch={(x) => onView({ ...view, search: x })}
          groups={GROUPS} group={group} onGroup={(x) => onView({ ...view, group: x })}
        >
          <ChipGroup label="Show" options={filters} value={filter} onChange={(x) => onView({ ...view, filter: x })} />
        </CatalogueToolbar>
        {selected !== undefined && <Unlisted what="device" selected={selected} places={places} known={rows.some((r) => idOf(r.device.uid, r.device.id) === selected)} onShow={clear} />}
        <div className="scroll-x" data-scroll="devices">
          <table className="t" aria-label="LRUs" style={{ minWidth: 960 }} {...list}>
            <thead>
              <tr>{COLUMNS.map((c) => <SortHeader key={c.key} label={c.label} width={c.width} active={sort === c.key} descending={descending} onSort={() => sortBy(c.key)} />)}</tr>
            </thead>
            <tbody>
              {groups.length === 0 && (
                <tr><td colSpan={COLUMNS.length} className="muted">{rows.length === 0 ? 'No LRUs in this project.' : filter === 'problems' && !results ? 'Which LRUs have problems is not known yet.' : <>No LRUs match. <button type="button" className="sig-link" onClick={clear}>Clear the search and filter</button></>}</td></tr>
              )}
              {groups.map((g) => (
                <GroupRows key={g.title || 'all'} title={g.title} count={g.rows.length} span={COLUMNS.length}>{g.rows.map((r) => { const id = idOf(r.device.uid, r.device.id); const place = `${g.title}|${id}`; return <Row key={r.device.id} row={r} id={id} place={place} selected={id === selected} tab={place === tab} known={!!results} />; })}</GroupRows>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

const idOf = (uid: string | undefined, name: string) => uid ?? name;

/** Memoized, so that a search draws only the rows it adds, and a choice only the two it changes. */
const Row = memo(function Row({ row: r, id, place, selected, tab, known }: { row: DeviceRow; id: string; place: string; selected: boolean; tab: boolean; known: boolean }) {
  const { device: d } = r;
  const rest = r.buses.length - NAMED;
  return (
    <tr {...rowProps(id, place, selected, tab)}>
      <th scope="row"><Go to="devices" param={d.id}>{d.id}</Go><div className="muted" style={{ fontWeight: 400 }}>{d.title}</div></th>
      <td>{r.type ?? <span className="muted">—</span>}{r.partNumber && <div className="mono muted">{r.partNumber}</div>}</td>
      <td>{r.buses.length ? <span title={rest > 0 ? r.buses.join(', ') : undefined}>{r.buses.slice(0, NAMED).join(', ')}{rest > 0 && <span className="muted"> and {rest} more</span>}</span> : <span className="warn">Not connected</span>}</td>
      <td><Count of={r.sends} /></td>
      <td><Count of={r.receives} /></td>
      <td>{d.sampling?.rateHz ? `${d.sampling.rateHz} Hz` : r.unsampled ? <span className="warn">Not set</span> : <span className="muted" title="It receives nothing">—</span>}</td>
      <td>{r.signals ? <span className={r.mapped < r.signals ? 'warn' : 'ok'}>{r.mapped} of {r.signals}</span> : <span className="muted">—</span>}</td>
      <td>{known ? <Problems errors={r.errors} warnings={r.warnings} /> : <span className="muted">Not known</span>}</td>
    </tr>
  );
});

function Count({ of }: { of: Message[] }) {
  const { project } = useProject();
  return of.length ? <span title={of.map((m) => calledWithSource(project, m)).join('\n')}>{of.length}</span> : <span className="muted">0</span>;
}

function Problems({ errors, warnings }: { errors: Finding[]; warnings: Finding[] }) {
  if (!errors.length && !warnings.length) return <span className="ok">None</span>;
  return (
    <span title={[...errors, ...warnings].map((f) => `${f.item}: ${f.text}`).join('\n')}>
      {errors.length > 0 && <span className="error" style={{ whiteSpace: 'nowrap' }}>{plural(errors.length, 'error')}</span>}
      {errors.length > 0 && warnings.length > 0 && ', '}
      {warnings.length > 0 && <span className="warn" style={{ whiteSpace: 'nowrap' }}>{plural(warnings.length, 'warning')}</span>}
    </span>
  );
}
