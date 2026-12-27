import { valueOf } from '../../../core/bindings/bound';
import { isOf } from '../../../core/bindings/cells';
import { choiceName } from '../../../core/bindings/configurations';
import type { Observation, Resolved } from '../../../core/bindings/resolve';
import { rowText, type ValueRow } from '../../../core/bindings/rows';
import type { Project } from '../../../core/model/types';

/** Beside the chain of the preview, a branch for each observer of the value: from where, how converted, how often, to what. */
export function ObserverBranches({ project: p, resolved, row }: { project: Project; resolved: Resolved; row: ValueRow }) {
  const { device, signalId, subscriptionId } = valueOf(p, row);
  const here = (x: { lru?: string; signal?: string; subscription?: string }) => x.lru === device && x.signal === signalId && x.subscription === subscriptionId && isOf(x, row);
  const recorded = resolved.observations.filter(here);
  // Those of which nothing is recorded, with why.
  const failed = resolved.diagnostics.filter((d) => d.observer && here(d) && (d.level === 'error' || d.level === 'warning') && !recorded.some((o) => o.id === d.record));
  if (!recorded.length && !failed.length) return null;

  const from = (o: Observation) => (o.point === 'variable'
    ? `from ${o.reads!.path} inside ${row.device}, of ${choiceName(p, o.reads!.target)}`
    : `from the wire, ${p.buses.find((b) => b.id === o.bus)?.name ?? o.bus} · ${o.frame}`);
  const converted = (o: Observation) => {
    const line = o.fromIcd;
    if (!line) return 'not converted: it cannot be worked out';
    if (line.scale === 1 && line.offset === 0) return o.unit ? `as it is, in ${o.unit}` : 'as it is';
    const offset = line.offset ? ` ${line.offset < 0 ? '−' : '+'} ${Math.abs(Number(line.offset.toPrecision(6)))}` : '';
    return `${o.icdUnit ?? 'ICD value'} × ${Number(line.scale.toPrecision(6))}${offset}, in ${o.unit ?? 'the ICD unit'}`;
  };
  return (
    <ul className="bd-branches" aria-label={`What records ${rowText(row)}`}>
      {recorded.map((o) => (
        <li key={`${o.id} ${o.frame ?? ''}`} className="bd-node">
          <div className="bd-node-title">Records · {choiceName(p, o.target).replace(/ \(records only\)$/, '')}</div>
          <div className="mono">{o.path}</div>
          <div className="bd-detail">{from(o)}</div>
          <div className="bd-detail">{converted(o)}</div>
          <div className="bd-detail">{o.sample === 'update' ? 'at each update' : `at ${o.sample.rateHz} Hz`}</div>
        </li>
      ))}
      {failed.map((d) => (
        <li key={`${d.code} ${d.record}`} className="bd-node">
          <div className="bd-node-title">Records · {choiceName(p, d.target!).replace(/ \(records only\)$/, '')}</div>
          <div>Not recorded</div>
          <div className="bd-detail">{d.message}</div>
        </li>
      ))}
    </ul>
  );
}
