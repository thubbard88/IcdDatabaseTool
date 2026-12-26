import { useId } from 'react';
import type { Cell } from '../../lib/bindings/cells';
import { FLIGHT_SOFTWARE, mappingsOf, SIMULATION, type Column } from '../../lib/bindings/columns';
import { worked } from '../../lib/bindings/bound';
import { removeNames } from '../../lib/bindings/moveNames';
import { pathWords } from '../../lib/bindings/pathText';
import { isDiscrete, isNoPath, pathRowText, type GridRow, type PathRow } from '../../lib/bindings/rows';
import { DiscreteInspector } from './DiscreteInspector';
import { nameText, targetOf, type Waiting } from '../../lib/bindings/waiting';
import { Go } from '../../lib/router';
import { noUnit, ownUnit } from '../../lib/softwareUnit';
import { messageText, sourceOf } from '../../lib/sources';
import type { Message, Project } from '../../model/types';
import { Id, KeyValue } from '../ui';
import { DraftInput } from './DraftInput';
import { TargetBinding, UNITS } from './TargetBinding';
import { Editing } from '../readOnly/Editing';
import { ClosestNames, missingFrom } from '../endpoints/ClosestNames';
import { boxAt } from './useDrafts';
import '../endpoints/endpoints.css';
import { WaitingNames, type ActOnNames } from './WaitingNames';
import { PathMaker } from './PathMaker';

interface Props {
  project: Project;
  row: GridRow;
  column: Column;
  cell: Cell;
  /** Whether the grid has a column for simulation signals. Where it has none, the box for one is here. */
  simulationShown: boolean;
  /** The names of its signal that nobody has assigned to a path. */
  waiting: Waiting[];
  onCommit: (row: GridRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: GridRow, column: Column, field: string, value: string) => string | undefined;
  /** Back to the cell. */
  onLeave: () => void;
  onGive: (cell: Cell, source: Message) => void;
  onAct: ActOnNames;
}

export function BindingInspector(props: Props) {
  const { row } = props;
  return isDiscrete(row) ? <DiscreteInspector {...props} row={row} /> : <SignalInspector {...props} row={row} />;
}

/** The selected cell: what the target calls the signal at this path, what the ICD says of it, and the path itself. */
function SignalInspector({ project: p, row, column, cell, simulationShown, waiting, onCommit, refusalOf, onLeave, onGive, onAct }: Props & { row: PathRow }) {
  const fields = column.apart ? [] : column.fields.map((f) => ({ of: column, ...f }));
  if (!simulationShown && column.key === 'fsw') fields.push(...SIMULATION.fields.map((f) => ({ of: SIMULATION, ...f })));
  const from = (m: Message) => sourceOf(p, m.id) ?? m.id;
  const units = useId();
  const own = column.key === 'fsw' && ownUnit(row.signal, row.mapping) ? column.bound(p, row) : undefined;
  const line = own && worked(row.signal, own.bound, row.role, own.kind);
  const boxFor = (of: Column, field: string) => boxAt(row.device, row.key, of.key, field);
  const none = isNoPath(row);
  const lost = none ? undefined : missingFrom(p, column, row);
  const others = column.key === 'fsw' && !none ? mappingsOf(p, row).slice(1) : [];
  /** What it says of a unit that the signal has not, also beside a name that the cell does not show. */
  const unitless = column.key === 'fsw' && !cell.say ? noUnit(row.signal, row.mapping) : undefined;
  const isOwn = (x: Waiting) => targetOf(x.record) === (column.key === SIMULATION.key ? FLIGHT_SOFTWARE.target : column.target);
  const unassigned = (head: string, says: string, names: Waiting[]) => names.length > 0 && (
    <section className="stack" aria-label={head}>
      <h3>{head}</h3>
      <p className="muted bd-says">{says}</p>
      <WaitingNames project={p} waiting={names} onAct={onAct} />
    </section>
  );
  return (
    <Editing>
    <div className="stack">
      <div>
        <h3><Go to="signals" param={row.signal.id}>{row.signal.name}</Go></h3>
        <Id>{row.signal.id}</Id> · <span className="secondary">{row.role}{row.from !== undefined && ` from ${row.from}`}</span>
        <div className="secondary">{row.messages.map((m) => messageText(p, m)).join(', ')}</div>
      </div>
      <KeyValue rows={[['Endpoint', column.name], ['ICD type', row.signal.type], ['ICD unit', row.signal.unit || 'None']]} />
      {unassigned('Not assigned to a path', 'Names of this signal here that nobody has said the path of. Say it here.', waiting.filter(isOwn))}
      {!none && cell.note && (
        <div className="callout warn stack" role="status">
          <p>
            {cell.open ? 'It does not say which source it is for.' : cell.say ?? (cell.state === 'unchecked' ? 'The software type is not stated.' : 'No frame carries it.')}
          </p>
          {cell.open && (
            <div className="row">
              {cell.open.sources.map((m) => <button key={m.id} type="button" className="btn" aria-label={`It is from ${from(m)}: ${cell.path || row.signal.name}`} onClick={() => onGive(cell, m)}>It is from {from(m)}</button>)}
            </div>
          )}
        </div>
      )}
      {!none && lost && <ClosestNames key={`${row.key}|${column.key}`} list={lost.list} name={lost.name} of={pathRowText(row)} onTake={(x) => onCommit(row, column, column.fields[0].key, x)} />}
      {!none && unitless && <p className="callout warn" role="status">{unitless}</p>}
      {!none && column.apart && <TargetBinding key={`${row.key}|${column.key}`} project={p} row={row} column={column} onCommit={onCommit} refusalOf={refusalOf} onLeave={onLeave} boxFor={boxFor} />}
      {!none && fields.map((f) => (
        <label key={`${row.key}|${f.of.key}|${f.key}`} className="field">
          <span>{f.label}</span>
          <DraftInput
            className="bd-in mono" place={boxFor(f.of, f.key)} list={f.key === 'unit' ? units : undefined} placeholder={f.key === 'unit' ? row.signal.unit : undefined} aria-label={`${f.label} of ${pathRowText(row)}`}
            value={f.of.read(p, row, f.key)} refusal={(v) => refusalOf(row, f.of, f.key, v)} onCommit={(v) => onCommit(row, f.of, f.key, v)} onLeave={onLeave}
          />
        </label>
      ))}
      {!column.apart && <datalist id={units}>{UNITS.map((x) => <option key={x} value={x} />)}</datalist>}
      {line && <p className="bd-worked"><span className="mono">{line}</span>, from the units</p>}
      {others.length > 0 && (
        <section className="stack" aria-label="Other variables of this path">
          <h3>Other variables of this path</h3>
          <p className="muted bd-says">A path has one variable, and a Git merge left more. Remove all but one here.</p>
          {others.map((m, i) => (
            <div key={i} className="row">
              <span className="mono">{nameText(m)}</span>
              <button type="button" className="btn danger" aria-label={`Remove the variable ${nameText(m)}`} onClick={() => onAct((q) => removeNames(q, [m]), `Removed ${nameText(m)}`, [m])}>Remove</button>
            </div>
          ))}
        </section>
      )}
      {unassigned('Not assigned in other columns', 'Names of this signal that nobody has said the path of. Say it here.', waiting.filter((x) => !isOwn(x)))}
      <PathOf project={p} row={row} />
    </div>
    </Editing>
  );
}

/** The path of the row, or why it has none, each with the way to where it is changed. */
function PathOf({ project: p, row }: { project: Project; row: PathRow }) {
  if (!row.path) {
    return (
      <section className="stack" aria-label="Path">
        <h3>Path</h3>
        <p>No path yet: nothing carries this signal {row.role === 'Sends' ? 'from' : 'to'} {row.device}. A name is for a path, so none can be entered before there is one.</p>
        {row.noPath?.missing.map((m) => <p key={`${m.frameId} ${m.port}`} className="muted">{[m.portName, m.bus].filter(Boolean).join(' · ')} would be one, but for a fault in the wiring. {m.reason}</p>)}
        <div className="row">
          <PathMaker row={row} />
        </div>
      </section>
    );
  }
  const x = pathWords(p, row.path);
  const rows: [string, string][] = [['Port', x.port || 'None'], ['Bus', x.bus], [row.path.channel ? 'Channel' : 'Frame', x.frame === row.path.frameId || row.path.channel ? row.path.frameId : `${x.frame} (${row.path.frameId})`]];
  if (x.bits) rows.push(['Position', x.bits]);
  if (x.rateHz !== undefined) rows.push(['Rate', `${x.rateHz} Hz`]);
  if (x.encoding) rows.push(['Encoding', x.encoding]);
  const at = { realization: row.path.transmission };
  return (
    <section className="stack" aria-label="Path">
      <h3>Path</h3>
      <p className="muted bd-says">Where {row.device} {row.role === 'Sends' ? 'sends' : 'receives'} this signal.{' '}
        {row.path.channel ? 'The channel is changed on Analog I/O.'
          : row.role === 'Sends' ? 'The buses it is sent on and the place in the frame are changed on Messages.'
            : 'Which paths count is chosen on Routing, and the place in the frame is changed on Messages.'}</p>
      <KeyValue rows={rows} />
      <div className="row">
        <Go to="routing" param={row.path.messageId} target={{ ...at, [row.role === 'Sends' ? 'publisher' : 'receiver']: row.device }}>Route</Go>
        <Go to="messages" param={row.path.messageId} target={{ ...at, ...(row.path.channel ? {} : { frame: row.path.frameId }), signal: row.signal.id }}>Layout</Go>
        {row.path.channel && <Go to="analog" param={row.path.bus}>Analog I/O</Go>}
      </div>
    </section>
  );
}
