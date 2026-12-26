import type { Cell } from '../../lib/bindings/cells';
import type { Column } from '../../lib/bindings/columns';
import type { DiscreteRow, GridRow } from '../../lib/bindings/rows';
import { Go } from '../../lib/router';
import type { Project } from '../../model/types';
import { Id, KeyValue } from '../ui';
import { TargetBinding } from './TargetBinding';
import { boxAt } from './useDrafts';

/** The selected cell of a discrete: what the target calls it, and the wire as the design has it. */
export function DiscreteInspector({ project: p, row, column, cell, onCommit, refusalOf, onLeave }: {
  project: Project; row: DiscreteRow; column: Column; cell: Cell;
  onCommit: (row: GridRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: GridRow, column: Column, field: string, value: string) => string | undefined;
  onLeave: () => void;
}) {
  const d = row.discrete;
  return (
    <div className="stack">
      <div>
        <h3><Go to="discretes" param={d.id}>{d.name}</Go></h3>
        <Id>{d.id}</Id> · <span className="secondary">{row.role}{row.from !== undefined && ` from ${row.from}`}</span>
        <div className="secondary">Discrete on {row.link}, {row.role === 'Sends' ? 'to' : 'from'} {row.to}</div>
      </div>
      <KeyValue rows={[['Endpoint', column.name], ['Active when the wire is', d.activeState], ['Active means', d.trueLabel || 'Not set'], ['Otherwise', d.falseLabel || 'Not set']]} />
      {cell.say && <p className="callout warn" role="status">{cell.say}</p>}
      {column.apart && <TargetBinding key={`${row.key}|${column.key}`} project={p} row={row} column={column} onCommit={onCommit} refusalOf={refusalOf} onLeave={onLeave} boxFor={(of, field) => boxAt(row.device, row.key, of.key, field)} />}
    </div>
  );
}
