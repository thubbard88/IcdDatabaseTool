import type { ReactNode } from 'react';
import { columnsOf } from '../../lib/bindings/columns';
import { standingAt } from '../../lib/bindings/configurations';
import { countText, endpointCounts } from '../../lib/bindings/counts';
import type { Project } from '../../model/types';

/** For the panel Status of an LRU: a row for each endpoint, with how much of the LRU it names. */
export function endpointStatus(p: Project, device: string, configurationId?: string): [string, ReactNode][] {
  const lru = p.devices.find((d) => d.id === device)?.uid ?? device;
  return columnsOf(p).filter((c) => c.shown(p)).map((c): [string, ReactNode] => {
    const own = endpointCounts(p, c.target, configurationId).lrus.get(lru)!;
    const at = standingAt(p, c.target, lru);
    if (!own.variables && (at === 'hardware' || at === 'off')) return [c.name, <span className="muted">{at === 'off' ? 'Off here' : 'Hardware here'}</span>];
    if (!own.total) return [c.name, <span className="muted">Nothing to name</span>];
    return [c.name, <span className={own.filled === own.total ? 'ok' : own.open ? 'warn' : undefined}>{countText(own)}</span>];
  });
}
