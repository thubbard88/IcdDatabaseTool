import { useContext } from 'react';
import { neededOf } from '../../../core/instances/installed';
import { deviceName } from '../../../core/instances/values';
import { Go } from '../../lib/router';
import { useInstances } from '../../model/instances';
import { Ctx } from '../../model/store';

/** The needs of installed LRUs that have no source, as Routing lists them: there is no subscription that the matrix could show. */
export function UnresolvedNeeds() {
  return useContext(Ctx) ? <Listed /> : null;
}

function Listed() {
  const { design } = useInstances();
  const open = design.devices.flatMap((d) => neededOf(design, d.id).flatMap((n) => (n.input && !n.sources.length ? [{ device: d.id, name: deviceName(design, d.id), input: n.input }] : [])));
  if (!open.length) return null;
  return (
    <section className="panel" aria-labelledby="routing-needs">
      <h2 id="routing-needs" style={{ marginBottom: 4 }}>Needs with no source yet</h2>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>Each stays listed until a source is chosen. It receives nothing for it yet.</p>
      <ul aria-label="Needs with no source yet" style={{ fontSize: 13 }}>
        {open.map((x) => <li key={`${x.device} ${x.input.id}`}><Go to="devices" param={x.name}>{x.name}</Go>: {x.input.name}, {x.input.required ? 'required' : 'optional'}</li>)}
      </ul>
    </section>
  );
}
