import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Column } from '../../lib/bindings/columns';
import type { EndpointCount } from '../../lib/bindings/counts';
import { carriesText, type EndpointRow, type Grouping, type PageGroup, type Standing } from '../../lib/bindings/endpointPage';
import { isDiscrete } from '../../lib/bindings/rows';
import type { TableLine } from '../../lib/bindings/table';
import { Go } from '../../lib/router';
import { useDrawn, type Line } from '../bindings/useDrawn';
import { Editing } from '../readOnly/Editing';
import { Id } from '../ui';
import { PathsOf, SignalOf, TypesAndUnits } from './EndpointTable';
import type { VariableEditing } from './useVariableEditing';
import { VariableCell } from './VariableCell';

/** One line of the table. `key` tells it apart from every other. */
export type Item = { key: string } & (
  | { kind: 'head'; group: PageGroup; standing: Standing; open: boolean; count?: EndpointCount }
  | { kind: 'line'; row: EndpointRow; line: TableLine }
  /** Under the rows of a group: how many more there are, and Fill many. */
  | { kind: 'more'; group: PageGroup; text?: string; all: number; fill: boolean; less: boolean }
  /** Groups without a variable, together. */
  | { kind: 'pile'; text: string; says: string; tone?: 'warn'; open: boolean; onToggle: () => void }
);
export const headLine = (group: string): string => `ep head ${group}`;
/** What each is thought to take until it has been drawn. */
const HEIGHT = { head: 42, line: 56, more: 38, pile: 42 };

/**
 * The variables of one endpoint: the variable first, then the signal that it stands for, its message and its paths. The
 * cell is that of the page of an LRU. Of a long table only what is in view is drawn.
 */
export function EndpointRows({ items, name, by, edit, column, went, onFold, onFill }: {
  items: Item[];
  name: string;
  by: Grouping;
  edit: VariableEditing;
  column: Column;
  /** The line that a link leads to, which has to be drawn. */
  went?: string;
  onFold: (group: PageGroup, to: 'open' | 'folded' | 'whole') => void;
  onFill: (device: string) => void;
}) {
  const { project: p } = edit;
  const body = useRef<HTMLTableSectionElement>(null);
  const lines = useMemo(() => items.map((x): Line => ({ key: x.key, height: HEIGHT[x.kind] })), [items]);
  /** The line with the focus stays drawn, however far the page is scrolled, and so does a box that is open. */
  const [at, setAt] = useState<string>();
  const box = edit.open && items.find((x) => x.kind === 'line' && x.line.paths.some((r) => r.key === edit.open!.row))?.key;
  const drawn = useDrawn(lines, body, [at, went, box]);

  const cell = (says: string, tone?: 'warn' | 'ok') => <span className={tone ?? 'muted'}>{says}</span>;
  const head = ({ key, group: g, standing, open, count }: Extract<Item, { kind: 'head' }>) => {
    const of = g.device ?? g.message?.name ?? 'Discretes';
    return (
      <tr key={key} role="row" className="ep-group" data-line={key}>
        <th role="rowheader" scope="rowgroup" colSpan={4}>
          <div className="ep-head-of">
            <span>
              <button type="button" className="ep-fold" aria-expanded={open} onClick={() => onFold(g, open ? 'folded' : 'open')}><span className="sr-only">Rows of {of}</span></button>{' '}
              {g.device !== undefined ? <><Go to="devices" param={count!.lru}>{of}</Go> <Id>{count!.lru}</Id>{count!.total > 0 && ` · ${carriesText(count!)}`}</>
                : g.message ? <><Go to="messages" param={g.message.id}>{of}</Go> <Id>{g.message.id}</Id></> : of}
            </span>
            <span>{cell(standing.says, standing.tone)}{g.device !== undefined && <> · <Go to="devices" param={count!.lru}>Open {of}</Go></>}</span>
          </div>
        </th>
      </tr>
    );
  };
  const row = ({ key, row: x, line }: Extract<Item, { kind: 'line' }>) => {
    const [first] = line.paths;
    const of = line.cells[0]!;
    const message = first.messages[0] ?? x.message;
    const lru = p.devices.find((d) => d.id === x.device);
    const does = first.role === 'Sends' ? 'sends' : `receives from ${first.from}`;
    const called = isDiscrete(first) ? 'Discrete' : message && <Go to="messages" param={message.id}>{message.name}</Go>;
    const own = <Go to="devices" param={lru?.uid ?? x.device}>{x.device}</Go>;
    return (
      <tr key={key} role="row" data-line={key} className={first.value === edit.edited ? 'selected' : undefined}>
        <td role="cell" tabIndex={-1} data-label={`Variable in ${name}`} data-row={of.rows[0].key} data-value={of.rows[0].value} data-col={column.key} className="ep-cell"><VariableCell of={of} edit={edit} /></td>
        <th role="rowheader" scope="row" className="ep-signal"><SignalOf row={first} /></th>
        <td role="cell" data-label={by === 'Message' ? 'LRU' : 'Message'}>{by === 'Message' ? own : called}<span className="bd-detail">{by === 'None' && <>{own} </>}{does}</span></td>
        <td role="cell" data-label={first.role === 'Sends' ? 'Sent on' : 'Received on'} className="ep-paths"><PathsOf project={p} paths={line.paths} message={message?.id} /></td>
      </tr>
    );
  };
  const more = ({ key, group: g, text, all, fill, less }: Extract<Item, { kind: 'more' }>) => {
    const of = g.device ?? g.message?.name ?? 'the discretes';
    const acts: ReactNode[] = [
      text && <button key="all" type="button" className="jump" onClick={() => onFold(g, 'whole')}>Show all {all} <span className="sr-only">of {of}</span></button>,
      less && <button key="less" type="button" className="jump" onClick={() => onFold(g, 'open')}>Show fewer <span className="sr-only">of {of}</span></button>,
      fill && <Editing key="fill"><button type="button" className="jump" onClick={() => onFill(g.device!)}>Fill many at {g.device}…</button></Editing>,
    ].filter(Boolean);
    return <tr key={key} role="row" className="ep-under" data-line={key}><td role="cell" colSpan={4} className="muted">{text} {acts.map((x, i) => <span key={i}>{i > 0 && ' · '}{x}</span>)}</td></tr>;
  };
  const pile = ({ key, text, says, tone, open, onToggle }: Extract<Item, { kind: 'pile' }>) => (
    <tr key={key} role="row" className="ep-group" data-line={key}>
      <th role="rowheader" scope="rowgroup" colSpan={4}>
        <div className="ep-head-of">
          <span>{text}</span>
          <span>{says && <>{cell(says, tone)} · </>}<button type="button" className="jump" aria-expanded={open} onClick={onToggle}>{open ? 'Hide them' : 'Show them'}<span className="sr-only">: {text}</span></button></span>
        </div>
      </th>
    </tr>
  );
  const draw = (x: Item) => (x.kind === 'head' ? head(x) : x.kind === 'line' ? row(x) : x.kind === 'more' ? more(x) : pile(x));
  const room = (height: number, key: string) => height > 0 && <tr key={key} aria-hidden="true" className="bd-room"><td colSpan={4} style={{ height }} /></tr>;

  return (
    <div ref={edit.table} tabIndex={-1} className="ep-table ep-one" data-configuration={edit.configuration?.id} onFocus={(e) => setAt((e.target as HTMLElement).closest<HTMLElement>('tr[data-line]')?.dataset.line)}>
      <table className="t" role="table" aria-label={`Variables of ${name}`} aria-rowcount={drawn && items.length + 1}>
        <thead role="rowgroup">
          <tr role="row">{[`Variable in ${name}`, 'Stands for the signal', by === 'Message' ? 'LRU' : 'Message', 'Sent or received on'].map((x) => <th key={x} role="columnheader" scope="col">{x}</th>)}</tr>
        </thead>
        <tbody ref={body} role="rowgroup">
          {!drawn ? items.map(draw) : (
            // One list, so that a row stays the same element, and a box in it keeps what is typed, as the window moves.
            [...drawn.parts.flatMap((x, i) => [room(x.before, `room ${i}`), ...items.slice(x.from, x.to).map(draw)]), room(drawn.after, 'room after')]
          )}
        </tbody>
      </table>
      <TypesAndUnits />
    </div>
  );
}
