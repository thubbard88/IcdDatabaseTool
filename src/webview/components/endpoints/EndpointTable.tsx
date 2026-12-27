import { useMemo, useState, type ReactNode } from 'react';
import type { Column } from '../../../core/bindings/columns';
import { pathWords } from '../../../core/bindings/pathText';
import { isDiscrete, isNoPath, subjectOf, type GridRow } from '../../../core/bindings/rows';
import { groupSays, pathsHead, type TableGroup, type TableRow } from '../../../core/bindings/table';
import { Go } from '../../lib/router';
import { messageText } from '../../../core/sources';
import type { Project } from '../../../core/model/types';
import { PathMaker } from '../bindings/PathMaker';
import { TYPES, UNITS } from '../bindings/TargetBinding';
import '../bindings/bindings.css';
import { Id } from '../ui';
import './endpoints.css';
import type { VariableEditing } from './useVariableEditing';
import { VariableCell } from './VariableCell';

/** So many rows are drawn at first, and so many more at a time: an LRU can receive some thousand signals. */
const MORE = 60;

/** The signal of a row: its name as a link, its ID, its type and its unit. */
export function SignalOf({ row }: { row: GridRow }) {
  const x = subjectOf(row);
  return (
    <>
      <Go to={isDiscrete(row) ? 'discretes' : 'signals'} param={x.id}>{x.name}</Go>
      <span className="bd-detail"><Id>{x.id}</Id>{!isDiscrete(row) && ` · ${[row.signal.type, row.signal.unit].filter(Boolean).join(', ')}`}</span>
    </>
  );
}

/** Each path on a line of its own: port, bus, frame or label, and the bit where it is one. `message` names the one of the group. */
export function PathsOf({ project: p, paths, message }: { project: Project; paths: GridRow[]; message?: string }) {
  return paths.map((row) => {
    if (isDiscrete(row)) return <div key={row.key} className="mono">{row.where}</div>;
    if (isNoPath(row) || !row.path) return <div key={row.key}><span className="muted">No path yet</span> <PathMaker row={row} /></div>;
    const { text, bits } = pathWords(p, row.path);
    const bit = /^bit \d+/.exec(bits ?? '')?.[0];
    return <div key={row.key} className="mono">{[text, bit].filter(Boolean).join(' · ')}{message !== undefined && row.path.messageId !== message && <span className="muted"> in {row.messages[0]?.name}</span>}</div>;
  });
}

/** What the boxes for a type and a unit propose. A table of variables has it once. */
export const TypesAndUnits = () => (
  <>
    <datalist id="ep-type">{TYPES.map((x) => <option key={x} value={x} />)}</datalist>
    <datalist id="ep-unit">{UNITS.map((x) => <option key={x} value={x} />)}</datalist>
  </>
);

/** "Sends AirData · 6 signals, each on CAN-A and on A429-TX3" */
const headOf = (p: Project, g: TableGroup): string => {
  const what = g.kind === 'discretes' ? 'Discretes' : `${g.kind === 'sends' ? 'Sends' : 'Receives'} ${g.message ? (g.kind === 'sends' ? g.message.name : messageText(p, g.message)) : ''}`;
  return `${what} · ${groupSays(g)}`;
};

/**
 * Software variables: a row for each signal that is sent and for each path that is received, a column for each endpoint
 * that is shown, by message. The rows can be of one LRU or of many. In a narrow window each row is a block of its own.
 */
export function EndpointTable({ groups, columns, edit, label, only, head }: {
  groups: TableGroup[];
  columns: Column[];
  edit: VariableEditing;
  label: string;
  /** Which rows are listed. All of them without it. */
  only?: (row: TableRow) => boolean;
  /** What stands under the name of a column. */
  head?: (column: Column) => ReactNode;
}) {
  const { project: p, configuration } = edit;
  const [most, setMost] = useState(MORE);
  const listed = useMemo(() => (only ? groups.map((g) => ({ ...g, rows: g.rows.filter(only) })) : groups).filter((g) => g.rows.length), [groups, only]);
  const total = listed.reduce((n, g) => n + g.rows.length, 0);
  // A box that is open further down, as one that a link led to, is always drawn.
  const at = edit.open && listed.flatMap((g) => g.rows).findIndex((r) => r.rows.some((x) => x.key === edit.open!.row));
  let left = Math.max(most, (at ?? -1) + 1);
  const drawn = listed.flatMap((g) => { const rows = g.rows.slice(0, left); left -= rows.length; return rows.length ? [{ g, rows }] : []; });
  const count = drawn.reduce((n, x) => n + x.rows.length, 0);
  const paths = pathsHead(groups);
  /** The head of an endpoint opens its page, with the LRU of this table open there. */
  const lru = groups[0] && p.devices.find((d) => d.id === groups[0].device);
  const there = lru && { device: lru.uid ?? lru.id };

  const line = (g: TableGroup, r: TableRow): ReactNode => r.lines.map(({ paths: of, cells }, i) => (
    <tr key={`${r.key} ${of[0].key}`} role="row" className={[r.rows[0].value === edit.edited ? 'selected' : '', i ? 'ep-next' : '', r.lines.length > i + 1 ? 'ep-goes-on' : ''].filter(Boolean).join(' ') || undefined}>
      {i === 0 && <th role="rowheader" scope="row" rowSpan={r.lines.length} className="ep-signal"><SignalOf row={r.rows[0]} /></th>}
      <td role="cell" data-label={r.rows[0].role === 'Sends' ? 'Sent on' : 'Received on'} className="ep-paths"><PathsOf project={p} paths={of} message={g.message?.id} /></td>
      {cells.map((x) => x && (
        <td key={x.column.key} role="cell" rowSpan={x.span} tabIndex={-1} data-label={x.column.name} data-row={x.rows[0].key} data-value={x.rows[0].value} data-col={x.column.key} className="ep-cell"><VariableCell of={x} edit={edit} /></td>
      ))}
    </tr>
  ));

  return (
    <div ref={edit.table} tabIndex={-1} className="ep-table" data-configuration={configuration?.id}>
      <table className="t" role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Signal</th>
            <th role="columnheader" scope="col">{paths}</th>
            {columns.map((c) => <th key={c.key} role="columnheader" scope="col" data-head={c.key}><Go to="endpoints" param={c.target} target={there}>{c.name}</Go> <span className="bd-mark">{c.apart ? 'beside the ICD' : 'in the ICD'}</span>{head?.(c)}</th>)}
          </tr>
        </thead>
        {drawn.map(({ g, rows }) => (
          <tbody key={g.key} role="rowgroup">
            <tr role="row" className="ep-group"><th role="columnheader" scope="rowgroup" colSpan={2 + columns.length}>{headOf(p, g)}</th></tr>
            {rows.map((r) => line(g, r))}
          </tbody>
        ))}
      </table>
      {count < total && <div className="row ep-more"><span className="muted">{count} of {total} rows are listed.</span><button type="button" className="btn" onClick={() => setMost(count + MORE)}>Show more</button><button type="button" className="btn" onClick={() => setMost(total)}>Show all {total}</button></div>}
      <TypesAndUnits />
    </div>
  );
}
