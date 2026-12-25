import { useId } from 'react';
import type { Cell } from '../../lib/bindings/cells';
import { SIMULATION, type Column } from '../../lib/bindings/columns';
import { placesOf } from '../../lib/bindings/places';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { Go } from '../../lib/router';
import { ownUnit } from '../../lib/softwareUnit';
import { messageText, sourceOf } from '../../lib/sources';
import type { Message, Project } from '../../model/types';
import { Id, KeyValue } from '../ui';
import { useProject } from '../../model/store';
import { bindingsOf, worked } from '../../lib/bindings/bound';
import { changeBinding } from '../../lib/bindings/edit';
import { DraftInput } from './DraftInput';
import { TargetBinding, UNITS } from './TargetBinding';
import { Editing } from '../readOnly/Editing';

interface Props {
  project: Project;
  row: ValueRow;
  column: Column;
  cell: Cell;
  /** Whether the grid has a column for simulation signals. Where it has none, the box for one is here. */
  simulationShown: boolean;
  onCommit: (row: ValueRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: ValueRow, column: Column, field: string, value: string) => string | undefined;
  /** Back to the cell. */
  onLeave: () => void;
  onGive: (cell: Cell, source: Message) => void;
}

/** The selected cell: what the target calls the value, what the ICD says of it, and where it is sent. */
export function BindingInspector({ project: p, row, column, cell, simulationShown, onCommit, refusalOf, onLeave, onGive }: Props) {
  const fields = column.apart ? [] : column.fields.map((f) => ({ of: column, ...f }));
  if (!simulationShown && column.key === 'fsw') fields.push(...SIMULATION.fields.map((f) => ({ of: SIMULATION, ...f })));
  const places = placesOf(p, row);
  const from = (m: Message) => sourceOf(p, m.id) ?? m.id;
  const { update } = useProject();
  const units = useId();
  const own = column.key === 'fsw' && ownUnit(row.signal, row.mapping) ? column.bound(p, row) : undefined;
  const line = own && worked(row.signal, own.bound, row.role, own.kind);
  /** One click chooses it, never by itself. */
  const readFrom = (via: string) => {
    const b = bindingsOf(p, column.target, row)[0];
    if (b) update((x) => changeBinding(x, b.id, { point: 'wire', via }).project ?? x);
    onLeave();
  };
  return (
    <Editing>
    <div className="stack">
      <div>
        <h3><Go to="signals" param={row.signal.id}>{row.signal.name}</Go></h3>
        <Id>{row.signal.id}</Id> · <span className="secondary">{row.role}{row.from !== undefined && ` from ${row.from}`}</span>
        <div className="secondary">{row.messages.map((m) => messageText(p, m)).join(', ')}</div>
      </div>
      <KeyValue rows={[['Target', column.name], ['ICD type', row.signal.type], ['ICD unit', row.signal.unit || 'None']]} />
      {cell.note && (
        <div className="callout warn stack" role="status">
          <p>
            {cell.open ? 'It does not say which source it is for.' : cell.say ?? (cell.state === 'unchecked' ? 'The software type is not stated.' : 'No frame carries it.')}
          </p>
          {cell.open && (
            <div className="row">
              {cell.open.sources.map((m) => <button key={m.id} type="button" className="btn" aria-label={`It is from ${from(m)}: ${cell.path || row.signal.name}`} onClick={() => onGive(cell, m)}>It is from {from(m)}</button>)}
            </div>
          )}
          {cell.vias && (
            <div className="row">
              {cell.vias.map((x) => <button key={x.id} type="button" className="btn" onClick={() => readFrom(x.id)}>Record from {x.text}</button>)}
            </div>
          )}
          {cell.note === 'no frame carries it' && <p><Go to="routing" param={row.messages[0].id}>Open Routing</Go></p>}
        </div>
      )}
      {column.apart && <TargetBinding key={`${row.key}|${column.key}`} project={p} row={row} column={column} onCommit={onCommit} refusalOf={refusalOf} onLeave={onLeave} />}
      {fields.map((f) => (
        <label key={`${row.key}|${f.of.key}|${f.key}`} className="field">
          <span>{f.label}</span>
          <DraftInput className="bd-in mono" list={f.key === 'unit' ? units : undefined} placeholder={f.key === 'unit' ? row.signal.unit : undefined} aria-label={`${f.label} of ${rowText(row)}`} value={f.of.read(p, row, f.key)} onCommit={(v) => onCommit(row, f.of, f.key, v)} onLeave={onLeave} />
        </label>
      ))}
      {!column.apart && <datalist id={units}>{UNITS.map((x) => <option key={x} value={x} />)}</datalist>}
      {line && <p className="bd-worked"><span className="mono">{line}</span>, from the units</p>}
      <section className="stack" aria-label="Where it is sent">
        <h3>Where it is sent</h3>
        {places.length === 0 && <p className="muted">No frame carries it. <Go to="routing" param={row.messages[0].id}>Routing</Go></p>}
        {places.map((x) => (
          <div key={`${x.messageId}|${x.realization.id}|${x.frame?.id ?? ''}`}>
            <div className="mono">{[x.realization.bus, x.frame?.id ?? 'Analog channel', x.label].filter(Boolean).join(' · ')}</div>
            <div className="secondary">{[x.rateHz === undefined ? undefined : `${x.rateHz} Hz`, x.encoding].filter(Boolean).join(' · ')}</div>
            <div className="row">
              <Go to="routing" param={x.messageId} target={{ realization: x.realization.id }}>Route</Go>
              <Go to="messages" param={x.messageId} target={{ realization: x.realization.id, ...(x.frame ? { frame: x.frame.id } : {}), signal: row.signal.id }}>Layout</Go>
            </div>
          </div>
        ))}
      </section>
    </div>
    </Editing>
  );
}
