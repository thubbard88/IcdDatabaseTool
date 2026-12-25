import { changeBinding } from '../../lib/bindings/edit';
import { wirePaths } from '../../lib/bindings/observed';
import { rowText, type ValueRow } from '../../lib/bindings/rows';
import { useProject } from '../../model/store';
import type { Project, SignalBinding } from '../../model/types';
import { DraftInput } from './DraftInput';

/** What only the binding of a recorder says: where it records from, by which path, how often, and whether it must. */
export function ObserverFields({ project: p, row, binding: b }: { project: Project; row: ValueRow; binding: SignalBinding }) {
  const { update } = useProject();
  const set = (patch: Partial<SignalBinding>) => update((x) => changeBinding(x, b.id, patch).project ?? x);
  const paths = wirePaths(p, row);
  const point = b.point ?? 'wire';
  const rate = typeof b.sample === 'object' ? String(b.sample.rateHz) : undefined;
  const of = rowText(row);
  const stale = b.via !== undefined && !paths.some((x) => x.id === b.via);
  return (
    <>
      <label className="field">
        <span>Records from</span>
        <select aria-label={`Records from, of ${of}`} value={point} onChange={(e) => set({ point: e.target.value as 'variable' | 'wire' })}>
          <option value="wire">The wire</option>
          <option value="variable">The variable inside the software</option>
        </select>
      </label>
      {point === 'wire' && (paths.length > 1 || b.via !== undefined) && (
        <label className="field">
          <span>Path on the bus</span>
          <select aria-label={`Path on the bus of ${of}`} value={b.via ?? ''} onChange={(e) => set({ via: e.target.value || undefined })}>
            <option value="">{paths.length > 1 ? 'Choose a path' : 'The only path'}</option>
            {paths.map((x) => <option key={x.id} value={x.id}>{x.text}</option>)}
            {stale && <option value={b.via}>A path that is gone</option>}
          </select>
        </label>
      )}
      <div className={rate === undefined ? undefined : 'bd-pair'}>
        <label className="field">
          <span>Sampled</span>
          <select aria-label={`Sampled, of ${of}`} value={rate === undefined ? 'update' : 'rate'} onChange={(e) => set({ sample: e.target.value === 'update' ? 'update' : { rateHz: paths.length ? 10 : 1 } })}>
            <option value="update">At each update</option>
            <option value="rate">At a rate</option>
          </select>
        </label>
        {rate !== undefined && (
          <label className="field">
            <span>Rate, Hz</span>
            <DraftInput
              className="bd-in mono" inputMode="decimal" aria-label={`Rate in Hz of ${of}`} value={rate}
              refusal={(v) => changeBinding(p, b.id, { sample: { rateHz: Number(v) } }).refused}
              onCommit={(v) => set({ sample: { rateHz: Number(v) } })}
              onLeave={() => (document.activeElement as HTMLElement).blur()}
            />
          </label>
        )}
      </div>
      <label className="row bd-optional"><input type="checkbox" checked={!!b.optional} onChange={(e) => set({ optional: e.target.checked || undefined })} /> Optional: where it cannot be recorded, that is a warning</label>
    </>
  );
}
