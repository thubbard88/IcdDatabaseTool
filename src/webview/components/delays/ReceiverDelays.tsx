import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import {
  arrange, basis, clearFilters, delayRows, filterCounts, groupOrder, isFiltered, isOpen, setGroups, setSearch, signedFigure, sortBy, summarize, summaryParts, toggleGroup, toggleRow, verdict,
  isAnalogDelay, DEFAULT_VIEW, type DelayGroup, type DelayRow, type GroupKey, type SortKey, type StatusFilter,
} from '../../../core/delayView';
import type { AnalogDelay } from '../../../core/analogDelay';
import type { ReceiverDelay } from '../../../core/endToEndDelay';
import { cameBack, Go, useRoute } from '../../lib/router';
import type { Target } from '../../../core/places';
import { plural } from '../../../core/routing';
import { marginText, outcomeTone } from '../../../core/timing';
import { useProject } from '../../model/store';
import { CatalogueToolbar, SortHeader } from '../CatalogueControls';
import { Definitions } from '../DelayTable';
import { refOf, type PathRef } from '../../../core/timingSelection';
import { useReviewTarget } from '../timing/useReviewTarget';
import { pagesOf, pageWith } from '../../lib/pages';
import { useView } from '../../lib/useView';
import { Paged } from '../Paged';
import { NamedViews } from '../NamedViews';
import { Chip, ChipGroup, Panel } from '../ui';
import { DelayDetail } from './DelayDetail';
import { useDelayView } from './useDelayView';
import '../timing/timing.css';
import './delays.css';

const GROUPS: { value: GroupKey; label: string }[] = [
  { value: 'receiver', label: 'Receiving LRU' },
  { value: 'signal', label: 'Signal' },
  { value: 'subsystem', label: 'Subsystem' },
  { value: 'publisher', label: 'Publishing LRU' },
  { value: 'message', label: 'Logical message' },
  { value: 'bus', label: 'Bus' },
  { value: 'status', label: 'Timing status' },
  { value: 'none', label: 'No grouping' },
];

const STATUSES: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'late', label: 'Late' }, { value: 'overloaded', label: 'Overloaded' }, { value: 'incomplete', label: 'Incomplete' }, { value: 'within', label: 'Within limit' }, { value: 'nolimit', label: 'No limit' },
];

const { expanded: _e, collapsed: _c, closedInSearch: _s, ...STANDARD_VIEW } = DEFAULT_VIEW;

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

  const pages = pagesOf(groups.map((g) => (isOpen(view, g.key) ? g.rows.length : 0)));
  /** The page that was turned to. Another list starts at its first page, and another path is shown where it is. */
  const list = JSON.stringify([filters, group, sort, descending]);
  const [turned, setTurned] = useView<{ list?: string; path?: string; page: number }>('timing/page', { page: 0 });
  const { param, target } = useRoute();
  // Back leads to the page that was left, also when another path has been looked at since.
  const [back] = useState(cameBack);
  const page = Math.min(pages.length - 1, (() => {
    if (turned.list === list && (back || turned.path === selected)) return turned.page;
    // What is chosen without a link is only a first suggestion, which does not move the list.
    if ((turned.list !== undefined && turned.list !== list) || (turned.list === undefined && !param && !target)) return 0;
    const at = groups.findIndex((g) => isOpen(view, g.key) && g.rows.some((x) => x.key === selected));
    return at < 0 ? 0 : pageWith(pages, at, groups[at].rows.findIndex((x) => x.key === selected));
  })());
  useEffect(() => { if (turned.list !== list || turned.path !== selected) setTurned({ list, path: selected, page }); });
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
            {/* Which rows are open is not part of a view. */}
            <NamedViews table="timing" now={{ search: view.search, status, estimated, group, sort, descending }} standard={STANDARD_VIEW} apply={(x) => change(() => ({ ...DEFAULT_VIEW, ...x }))} />
          </CatalogueToolbar>
          <div className="row dl-actions">
            <button type="button" className="btn" disabled={group === 'none' || allOpen} aria-label="Expand all groups" onClick={() => change((v) => setGroups(v, keys, true))}>Expand all</button>
            <button type="button" className="btn" disabled={group === 'none' || noneOpen} aria-label="Collapse all groups" onClick={() => change((v) => setGroups(v, keys, false))}>Collapse all</button>
            <button type="button" className="btn" disabled={!isFiltered(view)} onClick={() => change(clearFilters)}>Clear filters</button>
          </div>
          <Definitions id={id} />
          <Paged searched what="paths" pages={pages} page={page} onPage={(x) => setTurned({ list, path: selected, page: x })}>
          <div className="scroll-x" tabIndex={0} role="region" aria-label="Delay by receiver">
            <table className="t dl-table">
              <thead>
                <tr>
                  {columns.map((c) => <SortHeader key={c.key} label={c.label} className={c.className} describedBy={c.key === 'margin' ? `${id}-margin` : undefined} active={sort === c.key} descending={descending} onSort={() => change((v) => sortBy(v, c.key))} />)}
                </tr>
              </thead>
              {groups.length === 0 && <tbody><tr><td colSpan={columns.length} className="muted">No matching paths. Clear filters to see all {rows.length}.</td></tr></tbody>}
              {pages[page].map(({ group: at, from, to }) => ({ g: groups[at], from, to })).filter(({ g }) => g).map(({ g, from, to }) => (
                <Group key={g.key} group={g} from={from} to={to} by={group} open={isOpen(view, g.key)} expanded={view.expanded} span={columns.length} review={review} selected={selected} onSelect={onSelect} onToggle={() => change((v) => toggleGroup(v, g.key))} onRow={onRow} />
              ))}
            </table>
          </div>
          </Paged>
        </div>
      )}
      {rows.length > 0 && <p className="secondary" style={{ marginTop: 10, fontSize: 13 }}>From a new value at the publisher to its use at the receiver, at its slowest. Where the signal has an end-to-end limit, limit minus delay is the margin.</p>}
      <p className="muted" style={{ marginTop: 10, fontSize: 13 }}>
        Each LRU has one sampling method and rate, set on its page under <Go to="devices" target={review}>Installed LRUs</Go>. Where an LRU has several tasks, that setting stands for the one that uses the signal.
      </p>
    </Panel>
  );
}

function Group({ group, from, to, by, open, expanded, span, review, selected, onSelect, onToggle, onRow }: { group: DelayGroup; from: number; to: number; by: GroupKey; open: boolean; expanded: ReadonlySet<string>; span: number; review?: Target; selected?: string; onSelect?: (ref: PathRef) => void; onToggle: () => void; onRow: (key: string) => void }) {
  return (
    <tbody>
      {by !== 'none' && (
        <tr className="sig-group">
          <th scope="rowgroup" colSpan={span}>
            <button type="button" className="dl-toggle" aria-expanded={open} onClick={onToggle}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span>
              <span>{group.title}{from > 0 && ', continued'}{summaryParts(group.summary).map((x) => <Fragment key={x.text}>{' · '}<span className={x.tone}>{x.text}</span></Fragment>)}</span>
            </button>
          </th>
        </tr>
      )}
      {open && group.rows.slice(from, to).map((r) => <Row key={r.key} row={r} showReceiver={by !== 'receiver'} open={expanded.has(r.key)} review={review} selected={r.key === selected} onSelect={onSelect} onToggle={onRow} />)}
    </tbody>
  );
}

/** Memoized, so that opening one row does not draw the other thousand again. */
const Row = memo(function Row({ row, showReceiver, open, review, selected, onSelect, onToggle }: { row: DelayRow; showReceiver: boolean; open: boolean; review?: Target; selected: boolean; onSelect?: (ref: PathRef) => void; onToggle: (key: string) => void }) {
  const id = useId();
  const r = row.detail;
  const tone = outcomeTone(r);
  const none = row.status === 'overloaded';
  const signal = row.source === undefined ? row.signal.name : `${row.signal.name} from ${row.source}`;
  const name = <Go to="signals" param={row.signal.id} target={review} title={row.signal.id}>{row.signal.name}</Go>;
  return (
    <>
      <tr data-place={row.key} className={selected ? 'selected' : undefined}>
        <th scope="row">
          <div className="dl-name">
            <button type="button" className="dl-toggle" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`Details of ${signal} to ${row.receiver} on ${row.bus}, ${row.frame}`} onClick={() => onToggle(row.key)}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span>
            </button>
            {row.source === undefined ? name : <div className="dl-from">{name}<div className="muted">from {row.source}</div></div>}
            {onSelect && !isAnalogDelay(r) && <button type="button" className="btn dl-show" aria-pressed={selected} aria-label={`Show ${signal} to ${row.receiver} on ${row.bus}, ${row.frame}`} onClick={() => onSelect(refOf(r))}>{selected ? 'Shown' : 'Show'}</button>}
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
