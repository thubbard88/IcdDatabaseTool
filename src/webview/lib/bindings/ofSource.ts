import type { Project, SoftwareMapping } from '../../../model/types';
import { messagesAt, roleOf } from '../lookup';
import { mappingFor, otherSources, subscriptionOf } from '../sources';

export type MappingField = 'variable' | 'type' | 'unit' | 'requirement' | 'simulation';
export const FIELDS: MappingField[] = ['variable', 'type', 'unit', 'requirement', 'simulation'];

/** What a variable need not have is absent, and never empty: that would be another content, with another checksum. */
export function withoutEmpty(m: SoftwareMapping): void {
  if (!m.simulation) delete m.simulation;
  if (!m.unit) delete m.unit;
}

/**
 * The project with fields of the software mapping of one value changed, for a signal that the LRU has from different LRUs
 * in different messages (see `otherSources`): one row of it, and no other. What the other sources show is written down as
 * theirs first, so that it stays theirs whatever becomes of this one. The same project where nothing changes.
 */
export function withOwnMapping(p: Project, device: string, signalId: string, messageId: string, change: Partial<Record<MappingField, string>>): Project {
  const found = mappingFor(p, device, signalId, messageId);
  const own = roleOf(p, messageId, device) === 'S' ? subscriptionOf(p, messageId, device) : undefined;
  // The path of another source, or of what it sends, does not come along to this one.
  const cur = found?.frameId !== undefined && found.subscriptionId !== own ? { ...found, frameId: undefined, port: undefined } : found;
  if (FIELDS.every((f) => change[f] === undefined || (cur?.[f] ?? '') === change[f])) return p;
  const kept = otherSources(p, device, signalId).flatMap((m): SoftwareMapping[] => {
    const subscriptionId = subscriptionOf(p, m.id, device);
    const x = mappingFor(p, device, signalId, m.id);
    return subscriptionId !== own && x && x.frameId === undefined && x.subscriptionId !== subscriptionId && (x === cur || !x.subscriptionId) ? [{ ...x, subscriptionId }] : [];
  });
  const next: SoftwareMapping = { device, signalId, variable: '', type: '', requirement: '', ...cur, ...change, subscriptionId: own };
  if (own === undefined) delete next.subscriptionId;
  for (const f of ['frameId', 'port'] as const) if (next[f] === undefined) delete next[f];
  withoutEmpty(next);
  // One that names no source stays only for what the LRU sends itself.
  const sends = messagesAt(p, device).some((m) => m.signalIds.includes(signalId) && roleOf(p, m.id, device) === 'P');
  const goes = (m: SoftwareMapping) => m.device === device && m.signalId === signalId && (m === cur || m.frameId === undefined) && (m.subscriptionId === own || (!m.subscriptionId && !sends));
  return { ...p, mappings: [...p.mappings.filter((m) => !goes(m)), ...kept, ...(FIELDS.some((f) => next[f]) ? [next] : [])] };
}
