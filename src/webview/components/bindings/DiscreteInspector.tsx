import type { Cell } from '../../../core/bindings/cells';
import { SIMULATION, type Column } from '../../../core/bindings/columns';
import { variablesOfDiscrete } from '../../../core/discreteVariables';
import { pathRowText, type DiscreteRow, type GridRow } from '../../../core/bindings/rows';
import { Go } from '../../lib/router';
import type { Project } from '../../../core/model/types';
import { Id, KeyValue } from '../ui';
import { Editing } from '../readOnly/Editing';
import { DraftInput } from './DraftInput';
import { OtherVariables } from './OtherVariables';
import { TargetBinding } from './TargetBinding';
import { boxAt } from './useDrafts';
import type { ActOnNames } from './WaitingNames';

/** The selected cell of a discrete: what the target calls it, and the wire as the design has it. */
export function DiscreteInspector({ project: p, row, column, cell, simulationShown, onCommit, refusalOf, onLeave, onAct }: {
  project: Project; row: DiscreteRow; column: Column; cell: Cell;
  onCommit: (row: GridRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: GridRow, column: Column, field: string, value: string) => string | undefined;
  onLeave: () => void;
  simulationShown: boolean;
  onAct: ActOnNames;
}) {
  const d = row.discrete;
  // As for a signal: the name, and that of the simulation where the grid has no column for it.
  const boxes = column.apart ? [] : [{ of: column, ...column.fields[0] }, ...(!simulationShown && column.key === 'fsw' ? [{ of: SIMULATION, ...SIMULATION.fields[0] }] : [])];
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
      {boxes.length > 0 && (
        <Editing>
          {boxes.map((f) => (
            <label key={`${row.key}|${f.of.key}`} className="field">
              <span>{f.label}</span>
              <DraftInput
                className="bd-in mono" place={boxAt(row.device, row.key, f.of.key, f.key)} aria-label={`${f.label} of ${pathRowText(row)}`} value={f.of.read(p, row, f.key)}
                refusal={(v) => refusalOf(row, f.of, f.key, v)} onCommit={(v) => onCommit(row, f.of, f.key, v)} onLeave={onLeave}
              />
            </label>
          ))}
          <OtherVariables of="discrete" others={variablesOfDiscrete(p, row.device, d.id).slice(1)} onAct={onAct} />
        </Editing>
      )}
    </div>
  );
}
