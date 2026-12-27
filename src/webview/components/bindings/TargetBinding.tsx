import { useId, useState } from 'react';
import { worked } from '../../../core/bindings/bound';
import { bindingsHere, type Column } from '../../../core/bindings/columns';
import { isObserver, removeBinding } from '../../../core/bindings/edit';
import { convert, wrongUnit } from '../../../core/bindings/resolve/convert';
import { pathRowText, type GridRow } from '../../../core/bindings/rows';
import { standingOf } from '../../../core/people';
import { standingSaid } from '../../../core/governed';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { DraftInput } from './DraftInput';
import { ObserverFields } from './ObserverFields';
import { ObserverNames } from './ObserverNames';

export const TYPES = ['boolean', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float32', 'float64'];
export const UNITS = ['m/s', 'kt', 'km/h', 'ft/s', 'ft/min', 'm/s^2', 'ft/s^2', 'kt/s', 'g', 'm', 'km', 'ft', 'NM', 'rad', 'deg', 'rad/s', 'deg/s', 'rad/s^2', 'deg/s^2', 'K', 'degC', 'degF', 'Pa', 'hPa', 'kPa', 'psi', 'inHg', 's', 'ms', 'Hz', 'kg', 'lbm', 'N', 'lbf', 'V', 'A', '%'];

interface Props {
  project: Project;
  row: GridRow;
  column: Column;
  onCommit: (row: GridRow, column: Column, field: string, value: string) => void;
  refusalOf: (row: GridRow, column: Column, field: string, value: string) => string | undefined;
  onLeave: () => void;
  /** Which box a field is, so that what is typed in it is kept. */
  boxFor: (column: Column, field: string) => string;
}

/** In the inspector, the binding of a target that is no part of the design. */
export function TargetBinding({ project: p, row, column, onCommit, refusalOf, onLeave, boxFor }: Props) {
  const { saved, update, source } = useProject();
  const [stating, setStating] = useState(false);
  const list = useId();
  const [b, ...others] = bindingsHere(p, column.target, row);
  // A discrete has no type, unit or requirement.
  const signal = row.signal;
  const numeric = signal?.type === 'float' || signal?.type === 'uint';
  const wrong = b && signal && !!wrongUnit(convert(signal, b, 'binding').problems);
  const open = numeric && !!b && (stating || !!b.conversion || wrong);
  // A recorder is written the ICD value, also of a value that the LRU sends.
  const records = isObserver(p, column.target);
  const line = b && signal && worked(signal, b, records ? 'Receives' : row.role);

  const box = (field: string, label: string, choices?: string) => (
    <label className="field">
      <span>{label}</span>
      <DraftInput
        className="bd-in mono" place={boxFor(column, field)} list={choices} aria-label={`${label} of ${pathRowText(row)}`} value={column.read(p, row, field)}
        onCommit={(v) => onCommit(row, column, field, v)} refusal={(v) => refusalOf(row, column, field, v)} onLeave={onLeave}
      />
    </label>
  );

  return (
    <div className="stack">
      {box('path', records ? 'Primary name' : 'Name')}
      {records && b && <ObserverNames key={b.id} project={p} row={row} binding={b} />}
      {signal && (
        <div className="bd-pair">
          {box('type', 'Type', `${list}t`)}
          {box('unit', 'Unit', `${list}u`)}
          <div className="field"><span>ICD unit</span><div className="readonly">{signal.unit || 'None'}</div></div>
        </div>
      )}
      <datalist id={`${list}t`}>{TYPES.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id={`${list}u`}>{UNITS.map((x) => <option key={x} value={x} />)}</datalist>
      {line && <p className="bd-worked"><span className="mono">{line}</span>, {b.conversion ? 'stated' : 'from the units'}</p>}
      {numeric && b && !open && <div><button type="button" className="btn" onClick={() => setStating(true)}>State a conversion</button></div>}
      {open && (
        <fieldset className="bd-stated">
          <legend>State a conversion</legend>
          <p className="muted">ICD value = variable × scale + offset. It overrules the units, and stays when the unit is changed: then state it again.</p>
          <div className="bd-pair">
            {box('scale', 'Scale')}
            {box('offset', 'Offset')}
          </div>
          {b.conversion && <div><button type="button" className="btn" onClick={() => { setStating(false); onCommit(row, column, 'scale', ''); }}>Remove the stated conversion</button></div>}
        </fieldset>
      )}
      {records && b && <ObserverFields project={p} row={row} binding={b} place={boxFor(column, 'rate')} />}
      {signal && box('requirement', 'Requirement')}
      {box('note', 'Note')}
      {others.length > 0 && (
        <section className="stack" aria-label="Other bindings of this path">
          <h3>Other bindings of this path</h3>
          {others.map((x) => (
            <div key={x.id} className="row">
              <span className="mono">{x.path}</span>
              <button type="button" className="btn danger" aria-label={`Remove the binding ${x.path}`} onClick={() => { update((at) => removeBinding(at, x.id).project ?? at); onLeave(); }}>Remove</button>
            </div>
          ))}
        </section>
      )}
      {b && (
        <>
          <p className="muted">{standingSaid(source.governed, standingOf(p, saved, ['signalBindings', b.id]))}</p>
          <div>
            <button type="button" className="btn danger" onClick={() => { update((x) => removeBinding(x, b.id).project ?? x); onLeave(); }}>Remove binding</button>
          </div>
        </>
      )}
    </div>
  );
}
