import type { Project, SoftwareMapping } from '../model/types';
import { deviceMessages } from './coverage';

/** CSV import/export of one device's software mappings, keyed by signal ID. */

export const CSV_HEADER = ['signal_id', 'signal', 'variable', 'type', 'requirement', 'simulation'];

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function mappingsToCsv(p: Project, device: string): string {
  const rows: string[][] = [CSV_HEADER];
  for (const m of deviceMessages(p, device))
    for (const { signal, mapping } of m.signals)
      rows.push([signal.id, signal.name, mapping?.variable ?? '', mapping?.type ?? '', mapping?.requirement ?? '', mapping?.simulation ?? '']);
  return rows.map((r) => r.map(quote).join(',')).join('\n') + '\n';
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = false;
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      rows.push(row); row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** Apply CSV rows to the device's mappings. Unknown signal IDs are skipped. Returns the new list and counts. */
export function applyCsv(p: Project, device: string, text: string): { mappings: SoftwareMapping[]; applied: number; skipped: number } {
  const [head, ...body] = parseCsv(text);
  const col = (name: string) => head?.findIndex((h) => h.trim().toLowerCase() === name) ?? -1;
  const [iId, iVar, iType, iReq, iSim] = ['signal_id', 'variable', 'type', 'requirement', 'simulation'].map(col);
  if (iId < 0 || iVar < 0) return { mappings: p.mappings, applied: 0, skipped: body.length };
  const valid = new Set(deviceMessages(p, device).flatMap((m) => m.signals.map((s) => s.signal.id)));
  let mappings = p.mappings;
  let applied = 0;
  let skipped = 0;
  for (const r of body) {
    const signalId = (r[iId] ?? '').trim();
    if (!valid.has(signalId)) { skipped++; continue; }
    const next: SoftwareMapping = { device, signalId, variable: (r[iVar] ?? '').trim(), type: iType < 0 ? '' : (r[iType] ?? '').trim(), requirement: iReq < 0 ? '' : (r[iReq] ?? '').trim() };
    // A file without the simulation column leaves existing simulation names alone.
    const simulation = iSim < 0 ? mappings.find((m) => m.device === device && m.signalId === signalId)?.simulation : (r[iSim] ?? '').trim();
    if (simulation) next.simulation = simulation;
    mappings = mappings.filter((m) => !(m.device === device && m.signalId === signalId));
    if (next.variable || next.type || next.requirement || next.simulation) mappings = [...mappings, next];
    applied++;
  }
  return { mappings, applied, skipped };
}
