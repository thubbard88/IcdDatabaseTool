import type { ReactNode } from 'react';
import { columnsOf } from '../../../core/bindings/columns';
import { standingAt } from '../../../core/bindings/configurations';
import { countText, endpointCountAt } from '../../../core/bindings/counts';
import { Go } from '../../lib/router';
import type { Project } from '../../../core/model/types';

/** For the panel Status of an LRU: a row for each endpoint, with how much of the LRU it names. It opens the page of the endpoint, with this LRU open there. */
export function endpointStatus(p: Project, device: string, configurationId?: string): [string, ReactNode][] {
  const lru = p.devices.find((d) => d.id === device)?.uid ?? device;
  return columnsOf(p).filter((c) => c.shown(p)).map((c): [string, ReactNode] => {
    const own = endpointCountAt(p, c.target, lru, configurationId)!;
    const at = standingAt(p, c.target, lru);
    if (!own.variables && (at === 'hardware' || at === 'off')) return [c.name, <span className="muted">{at === 'off' ? 'Off here' : 'Hardware here'}</span>];
    if (!own.total) return [c.name, <span className="muted">Nothing to name</span>];
    return [c.name, <Go to="endpoints" param={c.target} target={{ device: lru }} aria-label={`${c.name}: ${countText(own)}`} className={own.filled === own.total ? 'ok' : own.open ? 'warn' : undefined}>{countText(own)}</Go>];
  });
}
