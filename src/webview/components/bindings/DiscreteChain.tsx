import { choiceName } from '../../../core/bindings/configurations';
import type { Resolved } from '../../../core/bindings/resolve';
import type { DiscreteRow } from '../../../core/bindings/rows';
import type { Project } from '../../../core/model/types';

/** How one discrete goes in the chosen configuration: who sets it, the wire, who reads it, and what records it. */
export function DiscreteChain({ project: p, resolved, row }: { project: Project; resolved: Resolved; row: DiscreteRow }) {
  const found = resolved.discretes.find((x) => x.discrete === row.discrete.id);
  if (!found) return <p className="muted">Both LRUs are off in this configuration.</p>;
  const lru = (id: string) => p.devices.find((d) => (d.uid ?? d.id) === id)?.id ?? id;
  const target = (id: string) => choiceName(p, id);
  const end = (id: string) => {
    const runs = resolved.lrus.find((l) => l.id === id);
    const name = found.variables.find((v) => v.lru === id)?.path;
    const what = runs?.runs === 'software' ? `${target(runs.target!)}: ${name ?? 'no name'}` : runs?.runs === 'off' ? 'off' : 'real hardware';
    return <><strong>{lru(id)}</strong> · {what}</>;
  };
  return (
    <ol className="bd-chain" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      <li className="bd-node">Sets it · {end(found.from)}</li>
      <li className="bd-node">{row.link}</li>
      <li className="bd-node">Reads it · {end(found.to)}</li>
      {found.observed.map((o) => <li key={o.id} className="bd-node">{target(o.target)} records {o.path} at {lru(o.lru)}</li>)}
      <li className="bd-node">{found.complete ? 'Complete' : 'Not complete'}</li>
    </ol>
  );
}
