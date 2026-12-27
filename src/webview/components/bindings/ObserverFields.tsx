import { useState } from 'react';
import { changeHere } from '../../../core/bindings/columns';
import { pathRowText, type GridRow } from '../../../core/bindings/rows';
import { useProject } from '../../model/store';
import type { Project, SignalBinding } from '../../../core/model/types';
import { DraftInput } from './DraftInput';

/** What only the binding of a recorder says: where it records from, how often, and whether it must. */
export function ObserverFields({ project: p, row, binding: b, place }: { project: Project; row: GridRow; binding: SignalBinding; place?: string }) {
  const { update } = useProject();
  const [refused, setRefused] = useState<string>();
  const set = (patch: Partial<SignalBinding>) => {
    const why = changeHere(p, row, b.id, patch).refused;
    setRefused(why);
    if (why === undefined) update((x) => changeHere(x, row, b.id, patch).project ?? x);
  };
  const point = b.point ?? 'wire';
  const rate = typeof b.sample === 'object' ? String(b.sample.rateHz) : undefined;
  const of = pathRowText(row);
  return (
    <>
      <label className="field">
        <span>Records from</span>
        <select aria-label={`Records from, of ${of}`} value={point} onChange={(e) => set({ point: e.target.value as 'variable' | 'wire' })}>
          <option value="wire">The wire</option>
          <option value="variable">The variable inside the software</option>
        </select>
      </label>
      <div className={rate === undefined ? undefined : 'bd-pair'}>
        <label className="field">
          <span>Sampled</span>
          <select aria-label={`Sampled, of ${of}`} value={rate === undefined ? 'update' : 'rate'} onChange={(e) => set({ sample: e.target.value === 'update' ? 'update' : { rateHz: 10 } })}>
            <option value="update">At each update</option>
            <option value="rate">At a rate</option>
          </select>
        </label>
        {rate !== undefined && (
          <label className="field">
            <span>Rate, Hz</span>
            <DraftInput
              className="bd-in mono" inputMode="decimal" place={place} aria-label={`Rate in Hz of ${of}`} value={rate}
              refusal={(v) => changeHere(p, row, b.id, { sample: { rateHz: Number(v) } }).refused}
              onCommit={(v) => set({ sample: { rateHz: Number(v) } })}
              onLeave={() => (document.activeElement as HTMLElement).blur()}
            />
          </label>
        )}
      </div>
      <label className="row bd-optional"><input type="checkbox" checked={!!b.optional} onChange={(e) => set({ optional: e.target.checked || undefined })} /> Optional: where it cannot be recorded, that is a warning</label>
      {refused !== undefined && <p className="bd-refused" role="alert">{refused}</p>}
    </>
  );
}
