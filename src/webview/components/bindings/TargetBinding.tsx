import { useId, useState } from 'react';
import { bindingsOf, unitsOf, worked } from '../../lib/bindings/bound';
import type { Column } from '../../lib/bindings/columns';
import { removeBinding } from '../../lib/bindings/edit';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { standingOf, standingText } from '../../lib/people';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { DraftInput } from './DraftInput';

const TYPES = ['boolean', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64'];
const UNITS = ['m/s', 'kt', 'km/h', 'ft/s', 'ft/min', 'm/s^2', 'ft/s^2', 'kt/s', 'g', 'm', 'km', 'ft', 'NM', 'rad', 'deg', 'rad/s', 'deg/s', 'rad/s^2', 'deg/s^2', 'K', 'degC', 'degF', 'Pa', 'hPa', 'kPa', 'psi', 'inHg', 's', 'ms', 'Hz', 'kg', 'lbm', 'N', 'lbf', 'V', 'A', '%'];

interface Props {
  project: Project;
  row: ValueRow;
  column: Column;
  onCommit: (row: ValueRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: ValueRow, column: Column, field: string, value: string) => string | undefined;
  onLeave: () => void;
}

/** In the inspector, the binding of a target that is no part of the design. */
export function TargetBinding({ project: p, row, column, onCommit, refusalOf, onLeave }: Props) {
  const { saved, update } = useProject();
  const [stating, setStating] = useState(false);
  const list = useId();
  const b = bindingsOf(p, column.target, row)[0];
  const units = b && unitsOf(row.signal, b);
  const numeric = row.signal.type === 'float' || row.signal.type === 'uint';
  const open = numeric && !!b && (stating || !!b.conversion || units!.kind === 'unknown' || units!.kind === 'incompatible');
  const line = b && worked(row.signal, b, row.role);

  const box = (field: string, label: string, choices?: string) => (
    <label className="field">
      <span>{label}</span>
      <DraftInput
        className="bd-in mono" list={choices} aria-label={`${label} of ${rowText(row)}`} value={column.read(p, row, field)}
        onCommit={(v) => onCommit(row, column, field, v)} refusal={(v) => refusalOf(row, column, field, v)} onLeave={onLeave}
      />
    </label>
  );

  return (
    <div className="stack">
      {box('path', 'Path')}
      <div className="bd-pair">
        {box('type', 'Type', `${list}t`)}
        {box('unit', 'Unit', `${list}u`)}
        <div className="field"><span>ICD unit</span><div className="readonly">{row.signal.unit || 'None'}</div></div>
      </div>
      <datalist id={`${list}t`}>{TYPES.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id={`${list}u`}>{UNITS.map((x) => <option key={x} value={x} />)}</datalist>
      {line && <p className="bd-worked"><span className="mono">{line}</span>, {units!.kind === 'stated' ? 'stated' : 'from the units'}</p>}
      {units?.kind === 'not-stated' && <p className="muted">No unit is stated, so {row.signal.unit} is assumed.</p>}
      {numeric && b && !open && <div><button type="button" className="btn" onClick={() => setStating(true)}>State a conversion</button></div>}
      {open && (
        <fieldset className="bd-stated">
          <legend>State a conversion</legend>
          <p className="muted">ICD value = variable × scale + offset. It overrules the units.</p>
          <div className="bd-pair">
            {box('scale', 'Scale')}
            {box('offset', 'Offset')}
          </div>
          {b.conversion && <div><button type="button" className="btn" onClick={() => { setStating(false); onCommit(row, column, 'scale', ''); }}>Remove the stated conversion</button></div>}
        </fieldset>
      )}
      {box('requirement', 'Requirement')}
      {box('note', 'Note')}
      {b && (
        <>
          <p className="muted">{standingText(standingOf(p, saved, ['signalBindings', b.id]))}</p>
          <div>
            <button type="button" className="btn danger" onClick={() => { update((x) => removeBinding(x, b.id).project ?? x); onLeave(); }}>Remove binding</button>
          </div>
        </>
      )}
    </div>
  );
}
