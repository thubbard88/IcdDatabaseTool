import type { Project, SoftwareMapping } from '../model/types';
import { deviceMessages } from './coverage';
import { parseCsv, toCsv } from './csv';
import { withOwnMapping } from './bindings/ofSource';
import { softwareFor } from './signalCatalogue';
import { otherSources, subscriptionOf } from './sources';

/**
 * CSV import/export of one device's software mappings, keyed by signal ID.
 * Where the device has a signal from several LRUs that send one message, the
 * column `subscription` says which of them a row is for. It is only there then.
 */

export const CSV_HEADER = ['signal_id', 'signal', 'variable', 'type', 'requirement', 'simulation'];

const usesOf = (p: Project, device: string, signalId: string) => softwareFor(p, signalId).filter((u) => u.device === device);

export function mappingsToCsv(p: Project, device: string): string {
  const rows = deviceMessages(p, device).flatMap((m) => m.signals.map(({ signal, mapping }) => ({
    source: usesOf(p, device, signal.id).find((u) => u.subscriptionId !== undefined && u.messages.includes(m.message))?.subscriptionId ?? mapping?.subscriptionId,
    cells: [signal.id, signal.name, mapping?.variable ?? '', mapping?.type ?? '', mapping?.requirement ?? '', mapping?.simulation ?? ''],
  })));
  const named = rows.some((r) => r.source !== undefined);
  return toCsv([named ? [...CSV_HEADER, 'subscription'] : CSV_HEADER, ...rows.map((r) => (named ? [...r.cells, r.source ?? ''] : r.cells))], { end: '\n' });
}

/** Apply CSV rows to the device's mappings. Unknown signal IDs are skipped, and rows that do not say which of several sources they are for. Returns the new list and counts. */
export function applyCsv(p: Project, device: string, text: string): { mappings: SoftwareMapping[]; applied: number; skipped: number } {
  const [head, ...body] = parseCsv(text);
  const col = (name: string) => head?.findIndex((h) => h.trim().toLowerCase() === name) ?? -1;
  const [iId, iVar, iType, iReq, iSim, iSub] = ['signal_id', 'variable', 'type', 'requirement', 'simulation', 'subscription'].map(col);
  if (iId < 0 || iVar < 0) return { mappings: p.mappings, applied: 0, skipped: body.length };
  const valid = new Set(deviceMessages(p, device).flatMap((m) => m.signals.map((s) => s.signal.id)));
  /** The use of the signal that a row is for. */
  const useFor = (signalId: string, named: string) => {
    const uses = usesOf(p, device, signalId);
    if (named) return uses.find((u) => u.subscriptionId === named || (u.subscriptionId === undefined && u.messages.some((m) => subscriptionOf(p, m.id, device) === named)));
    return uses.find((u) => u.subscriptionId === undefined) ?? (uses.length === 1 ? uses[0] : undefined);
  };
  /** The message of a row that names one of several sources in different messages: it changes that one alone. */
  const ownMessage = (signalId: string, named: string) => (named ? otherSources(p, device, signalId).find((m) => subscriptionOf(p, m.id, device) === named) : undefined);
  let mappings = p.mappings;
  let applied = 0;
  let skipped = 0;
  for (const r of body) {
    const signalId = (r[iId] ?? '').trim();
    const named = iSub < 0 ? '' : (r[iSub] ?? '').trim();
    const message = valid.has(signalId) ? ownMessage(signalId, named) : undefined;
    if (message) {
      mappings = withOwnMapping({ ...p, mappings }, device, signalId, message.id, {
        variable: r[iVar] ?? '', type: iType < 0 ? '' : r[iType] ?? '', requirement: iReq < 0 ? '' : r[iReq] ?? '',
        ...(iSim < 0 ? {} : { simulation: r[iSim] ?? '' }),
      }).mappings;
      applied++;
      continue;
    }
    const use = valid.has(signalId) ? useFor(signalId, named) : undefined;
    if (!use) { skipped++; continue; }
    // What the row takes the place of, also when an earlier row of the file put it there.
    const source = use.subscriptionId ?? use.mapping?.subscriptionId;
    const mine = (m: SoftwareMapping) => m.device === device && m.signalId === signalId && (m.subscriptionId === source || m === use.mapping);
    const next: SoftwareMapping = { device, signalId, variable: r[iVar] ?? '', type: iType < 0 ? '' : r[iType] ?? '', requirement: iReq < 0 ? '' : r[iReq] ?? '' };
    // A file without the simulation column leaves existing simulation names alone.
    const simulation = iSim < 0 ? mappings.find(mine)?.simulation : r[iSim] ?? '';
    if (simulation) next.simulation = simulation;
    if (source !== undefined) next.subscriptionId = source;
    mappings = mappings.filter((m) => !mine(m));
    if (next.variable || next.type || next.requirement || next.simulation) mappings = [...mappings, next];
    applied++;
  }
  return { mappings, applied, skipped };
}
