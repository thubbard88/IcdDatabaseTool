import { Fragment, memo, useCallback, useDeferredValue, useId, useMemo } from 'react';
import {
  arrange, basis, clearFilters, delayRows, filterCounts, groupOrder, isFiltered, isOpen, setGroups, setSearch, signedFigure, sortBy, summarize, summaryParts, toggleGroup, toggleRow, verdict,
  isAnalogDelay, type DelayGroup, type DelayRow, type GroupKey, type SortKey, type StatusFilter,
} from '../../lib/delayView';
import type { AnalogDelay } from '../../lib/analogDelay';
import type { ReceiverDelay } from '../../lib/endToEndDelay';
import { Go, type Target } from '../../lib/router';
import { plural } from '../../lib/routing';
import { marginText, outcomeTone } from '../../lib/timing';
import { useProject } from '../../model/store';
import { CatalogueToolbar, SortHeader } from '../CatalogueControls';
import { Definitions } from '../DelayTable';
import { refOf, type PathRef } from '../../lib/timingSelection';
import { useReviewTarget } from '../timing/useReviewTarget';
import { Chip, ChipGroup, Panel } from '../ui';
import { DelayDetail } from './DelayDetail';
import { useDelayView } from './useDelayView';
import '../timing/timing.css';
import './delays.css';

const GROUPS: { value: GroupKey; label: string }[] = [
  { value: 'receiver', label: 'Receiving LRU' },
  { value: 'signal', label: 'Signal' },
  { value: 'subsystem', label: 'Subsystem' },
  { value: 'publisher', label: 'Publishing device' },
  { value: 'message', label: 'Logical message' },
  { value: 'bus', label: 'Bus' },
  { value: 'status', label: 'Timing status' },
  { value: 'none', label: 'No grouping' },
];

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'late', label: 'Late' }, { value: 'overloaded', label: 'Overloaded' }, { value: 'incomplete', label: 'Incomplete' }, { value: 'within', label: 'Within limit' }, { value: 'nolimit', label: 'No limit' },
];

interface Column {
  key: SortKey;
  label: string;
  /** dl-more leaves the table on a narrow panel; the row's detail holds the same figures. */
  className?: string;
}
const COLUMNS: Column[] = [
  { key: 'signal', label: 'Signal' },
  { key: 'message', label: 'Message / frame', className: 'dl-more' },
  { key: 'bus', label: 'Bus', className: 'dl-more' },
  { key: 'receiver', label: 'Receiver' },
  { key: 'delay', label: 'Delay (ms)', className: 'num dl-more' },
  { key: 'limit', label: 'Limit (ms)', className: 'num dl-more' },
  { key: 'margin', label: 'Margin (ms)', className: 'num' },
  { key: 'status', label: 'Status' },
];

/** End-to-end delay of every signal to every receiving LRU, to search, group and open row by row. */
export function ReceiverDelays({ delays, analog, selected, onSelect }: { delays: ReceiverDelay[]; analog?: AnalogDelay[]; /** Key of the path shown beside the list. */ selected?: string; onSelect?: (ref: PathRef) => void }) {
  const { project } = useProject();
  const review = useReviewTarget();
  const id = useId();
  const [view, change] = useDelayView();
  const rows = useMemo(() => delayRows(project, delays, analog), [project, delays, analog]);
  // Typing stays quick with a long list: the box follows the keys and the list catches up.
  const search = useDeferredValue(view.search);
  const { status, estimated, group, sort, descending } = view;
  const filters = useMemo(() => ({ search, status, estimated }), [search, status, estimated]);
  const groups = useMemo(() => arrange(rows, { ...filters, group, sort, descending }, groupOrder(project, group)), [rows, filters, group, sort, descending, project]);
  const counts = useMemo(() => filterCounts(rows, filters), [rows, filters]);
  const shown = useMemo(() => summarize(groups.flatMap((g) => g.rows)), [groups]);
  const columns = group === 'receiver' ? COLUMNS.filter((c) => c.key !== 'receiver') : COLUMNS;
  const onRow = useCallback((key: string) => change((v) => toggleRow(v, key)), [change]);
  const keys = groups.map((g) => g.key);
  const noneOpen = keys.every((k) => !isOpen(view, k));
  const allOpen = keys.every((k) => isOpen(view, k));

  const note = <span aria-live="polite" className="dl-count">{shown.paths === rows.length ? plural(rows.length, 'path') : `${shown.paths} of ${plural(rows.length, 'path')}`} · {plural(shown.signals, 'signal')}</span>;
  return (
    <Panel title="End-to-end delay by receiver" note={rows.length ? note : undefined}>
      {rows.length === 0 ? (
        <p className="muted">No timing paths configured. A path needs a signal with a specified delay, in a frame with a rate, on a bus with a bit rate that an LRU receives. Set <Go to="signals" target={review}>specified delays</Go> or check <Go to="routing" target={review}>Routing</Go>.</p>
      ) : (
        <div className="dl">
          <CatalogueToolbar
            search={view.search} placeholder="Signal, message, LRU, bus, frame or sampling method" onSearch={(x) => change((v) => setSearch(v, x))}
            groups={GROUPS} group={group} onGroup={(x) => change((v) => ({ ...v, group: x }))}
          >
            <ChipGroup label="Show" options={STATUSES.filter((s) => s.value !== 'nolimit' || counts.nolimit > 0 || status === 'nolimit').map((s) => ({ value: s.value, label: `${s.label} ${counts[s.value]}` }))} value={status} onChange={(x) => change((v) => ({ ...v, status: x }))} />
            <Chip pressed={estimated} title="Only paths whose time on the bus is an estimate" onClick={() => change((v) => ({ ...v, estimated: !v.estimated }))}>Estimated {counts.estimated}</Chip>
          </CatalogueToolbar>
          <div className="row dl-actions">
            <button type="button" className="btn" disabled={group === 'none' || allOpen} aria-label="Expand all groups" onClick={() => change((v) => setGroups(v, keys, true))}>Expand all</button>
            <button type="button" className="btn" disabled={group === 'none' || noneOpen} aria-label="Collapse all groups" onClick={() => change((v) => setGroups(v, keys, false))}>Collapse all</button>
            <button type="button" className="btn" disabled={!isFiltered(view)} onClick={() => change(clearFilters)}>Clear filters</button>
            <span className="secondary">From a new value at the publisher to its use at the receiver, at its slowest. Where the signal has an end-to-end limit, limit minus delay is the margin.</span>
          </div>
          <Definitions id={id} />
          <div className="scroll-x" tabIndex={0} role="region" aria-label="Delay by receiver">
            <table className="t dl-table">
              <thead>
                <tr>
                  {columns.map((c) => <SortHeader key={c.key} label={c.label} className={c.className} describedBy={c.key === 'margin' ? `${id}-margin` : undefined} active={sort === c.key} descending={descending} onSort={() => change((v) => sortBy(v, c.key))} />)}
                </tr>
              </thead>
              {groups.length === 0 && <tbody><tr><td colSpan={columns.length} className="muted">No matching paths. Clear filters to see all {rows.length}.</td></tr></tbody>}
              {groups.map((g) => (
                <Group key={g.key} group={g} by={group} open={isOpen(view, g.key)} expanded={view.expanded} span={columns.length} review={review} selected={selected} onSelect={onSelect} onToggle={() => change((v) => toggleGroup(v, g.key))} onRow={onRow} />
              ))}
            </table>
          </div>
        </div>
      )}
      <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
        Each LRU has one sampling method and rate, set on its <Go to="devices" target={review}>Devices</Go> page. Where an LRU has several tasks, that setting stands for the one that uses the signal.
      </p>
    </Panel>
  );
}

function Group({ group, by, open, expanded, span, review, selected, onSelect, onToggle, onRow }: { group: DelayGroup; by: GroupKey; open: boolean; expanded: ReadonlySet<string>; span: number; review?: Target; selected?: string; onSelect?: (ref: PathRef) => void; onToggle: () => void; onRow: (key: string) => void }) {
  return (
    <tbody>
      {by !== 'none' && (
        <tr className="sig-group">
          <th scope="rowgroup" colSpan={span}>
            <button type="button" className="dl-toggle" aria-expanded={open} onClick={onToggle}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span>
              <span>{group.title}{summaryParts(group.summary).map((x) => <Fragment key={x.text}>{' · '}<span className={x.tone}>{x.text}</span></Fragment>)}</span>
            </button>
          </th>
        </tr>
      )}
      {open && group.rows.map((r) => <Row key={r.key} row={r} showReceiver={by !== 'receiver'} open={expanded.has(r.key)} review={review} selected={r.key === selected} onSelect={onSelect} onToggle={onRow} />)}
    </tbody>
  );
}

/** Memoized, so that opening one row does not draw the other thousand again. */
const Row = memo(function Row({ row, showReceiver, open, review, selected, onSelect, onToggle }: { row: DelayRow; showReceiver: boolean; open: boolean; review?: Target; selected: boolean; onSelect?: (ref: PathRef) => void; onToggle: (key: string) => void }) {
  const id = useId();
  const r = row.detail;
  const tone = outcomeTone(r);
  const none = row.status === 'overloaded';
  return (
    <>
      <tr data-place={row.key} className={selected ? 'selected' : undefined}>
        <th scope="row">
          <div className="dl-name">
            <button type="button" className="dl-toggle" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`Details of ${row.signal.name} to ${row.receiver} on ${row.bus}, ${row.frame}`} onClick={() => onToggle(row.key)}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            </button>
            <Go to="signals" param={row.signal.id} target={review} title={row.signal.id}>{row.signal.name}</Go>
            {onSelect && !isAnalogDelay(r) && <button type="button" className="btn dl-show" aria-pressed={selected} aria-label={`Show ${row.signal.name} to ${row.receiver} on ${row.bus}, ${row.frame}`} onClick={() => onSelect(refOf(r))}>{selected ? 'Shown' : 'Show'}</button>}
          </div>
        </th>
        <td className="dl-more">{row.message.name} · <span className="mono">{row.frame}</span></td>
        <td className="dl-more">{row.bus}</td>
        {showReceiver && <td><Go to="devices" param={row.receiver} target={review}>{row.receiver}</Go></td>}
        <td className="num dl-more">{none ? <span className="error">No limit</span> : row.delayMs === undefined ? `at least ${row.knownDelayMs!.toFixed(2)}` : row.delayMs.toFixed(2)}</td>
        <td className="num dl-more">{row.limitMs === undefined ? <span className="muted">Not set</span> : row.limitMs.toFixed(2)}</td>
        <td className="num">{row.limitMs === undefined ? <span className="muted">—</span> : <span className={tone}>{row.marginMs === undefined ? marginText(row.detail) : signedFigure(row.marginMs)}</span>}</td>
        <td><span className={tone}>{verdict(row)}</span><div className="muted dl-basis">{basis(row)}</div></td>
      </tr>
      {open && <tr id={id} data-place={`${row.key}|detail`}><td colSpan={showReceiver ? COLUMNS.length : COLUMNS.length - 1} className="dl-open"><DelayDetail row={row} review={review} /></td></tr>}
    </>
  );
});
