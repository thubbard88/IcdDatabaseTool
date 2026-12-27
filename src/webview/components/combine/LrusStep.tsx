import { alike, publishedBy, readBy, withModel } from '../../lib/combine';
import { deviceName, interfaceRevision } from '../../../core/instances/values';
import { plural } from '../../../core/routing';
import { controlId, Pick, problemOf } from '../guided/fields';
import { Panel } from '../ui';
import type { StepProps } from './Combine';

export function LrusStep({ d, draft, edit, problems }: StepProps) {
  const others = d.devices.filter((x) => x.id !== draft.model).map((x) => ({ x, same: draft.model ? alike(d, draft.model, x.id) : 0 })).sort((a, b) => b.same - a.same);
  const wrong = problemOf(problems, 'others');
  const toggle = (id: string, on: boolean) => edit((y) => ({ ...y, others: d.devices.map((z) => z.id).filter((z) => (z === id ? on : y.others.includes(z))) }));
  return (
    <div className="as-body">
      <Panel title="Start from">
        <div className="as-form">
          <Pick field="model" label="LRU that the others are to be like" value={draft.model} onChange={(id) => edit((x) => withModel(x, id))} problems={problems} hint="The description is made from what it sends and reads. Take the one that has the most.">
            <option value="">Choose an LRU</option>
            {d.devices.map((x) => { const pin = interfaceRevision(d, x.interfaceRevision); return <option key={x.id} value={x.id}>{deviceName(d, x.id)}{pin ? `, has ${pin.name} ${pin.label}` : ''}</option>; })}
          </Pick>
        </div>
      </Panel>
      {draft.model && (
        <Panel title="Combine with" note={`${draft.others.length} chosen`}>
          <fieldset id={controlId('others')} tabIndex={-1} aria-describedby={wrong.length ? `${controlId('others')}-error` : undefined}>
            <legend>LRUs whose messages carry the same signals are listed first</legend>
            <div className="as-choices stack">
              {others.map(({ x, same }) => (
                <label key={x.id} className="as-check">
                  <input type="checkbox" checked={draft.others.includes(x.id)} onChange={(e) => toggle(x.id, e.target.checked)} />
                  <span><strong>{deviceName(d, x.id)}</strong>{x.title ? ` ${x.title}` : ''}<br /><span className="as-hint">Publishes {plural(publishedBy(d, x.id).length, 'message')}, {same || 'none'} with the same signals. Reads {plural(readBy(d, x.id).length, 'message')}.</span></span>
                </label>
              ))}
              {!others.length && <p className="muted">There is no other LRU in this project.</p>}
            </div>
          </fieldset>
          {wrong.length > 0 && <span id={`${controlId('others')}-error`} className="as-error">{wrong.join(' ')}</span>}
        </Panel>
      )}
    </div>
  );
}
