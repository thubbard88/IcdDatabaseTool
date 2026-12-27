import { useMemo } from 'react';
import { affectedBy, type Movable } from '../../../core/instances/upgradeAffected';
import type { InstanceView } from '../../lib/instances/view';
import type { InstanceDesign } from '../../../core/instances/types';
import { list, plural } from '../../../core/routing';
import './installation.css';

export interface Choosable extends Movable { name: string; /** Label of the revision it has. */ from?: string }

/** The LRUs that can go to another revision, with what each reaches. Nobody is chosen but by a tick or by "Select all". */
export function ChooseLrus({ view: { design, project }, label, rows, to, trial, ticked, onTicked }: {
  view: InstanceView;
  label: string;
  rows: Choosable[];
  /** Label of the revision to go to. */
  to: string;
  /** Moves all of the rows, on a copy. Nothing where that is refused. The same function while nothing it uses has changed. */
  trial: () => InstanceDesign | undefined;
  ticked: ReadonlySet<string>;
  onTicked: (x: ReadonlySet<string>) => void;
}) {
  const key = JSON.stringify(rows.map(({ id, messages, lru }) => ({ id, messages, lru })));
  const affected = useMemo(() => affectedBy(design, project, JSON.parse(key) as Movable[], trial()), [design, project, key, trial]);
  const every = rows.every((x) => ticked.has(x.id));
  const tick = (id: string, on: boolean) => { const next = new Set(ticked); if (on) next.add(id); else next.delete(id); onTicked(next); };
  return (
    <div className="stack">
      <div className="row"><SelectAll every={every} onChange={(on) => onTicked(new Set(on ? rows.map((x) => x.id) : []))} /></div>
      <div className="scroll-x inst-choose">
        <table className="t" aria-label={label}>
          <thead><tr><th scope="col">LRU</th><th scope="col">Pinned revision</th><th scope="col">Proposed revision</th><th scope="col">Affected receivers</th><th scope="col">Names that go with it</th></tr></thead>
          <tbody>
            {rows.map((x) => {
              const { receivers, bindings, lrus } = affected.get(x.id)!;
              return (
                <tr key={x.id}>
                  <th scope="row">
                    <label className="inst-tick">
                      <input type="checkbox" checked={ticked.has(x.id)} onChange={(e) => tick(x.id, e.target.checked)} />
                      <span>{x.name}</span>
                    </label>
                  </th>
                  <td>{x.from}</td>
                  <td>{to}</td>
                  <td>{receivers.length ? list(receivers) : <span className="muted">None</span>}</td>
                  <td>{bindings ? `${plural(bindings, 'name')} at ${plural(lrus, 'LRU')}` : <span className="muted">None</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** One button, which is never disabled under the focus: once all are selected it clears them. */
export const SelectAll = ({ every, onChange }: { every: boolean; onChange: (on: boolean) => void }) => (
  <button type="button" className="btn" onClick={() => onChange(!every)}>{every ? 'Clear selection' : 'Select all'}</button>
);
