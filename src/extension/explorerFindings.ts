import { runChecks, type Finding } from '../webview/lib/checks';
import { sortFindings } from '../webview/lib/dispositions';
import { messageById, signalById } from '../webview/lib/routing';
import { recordsOf as sharedRecords } from '../webview/lib/sharedRecords';
import type { Project } from '../webview/model/types';

/** The open errors and warnings of the checks, by the record they are about, for the badges in the side bar. */

export type Kind = 'device' | 'bus' | 'message' | 'signal' | 'definition' | 'interface';
/** A record by its permanent ID: a device by its `uid`, a bus by its `id`. */
export interface Ref { kind: Kind; id: string }
export const keyOf = (r: Ref) => `${r.kind}:${r.id}`;

export interface Counts { errors: number; warnings: number }

export interface FindingIndex {
  /** By `keyOf`. */
  byRecord: Map<string, Counts & { first: string }>;
  /** Every finding that is about any record of the kind, each counted once. */
  byKind: Map<Kind, Counts>;
  /** Every open error and warning, each counted once however many records it names. */
  total: Counts;
}

const tally = (fs: Finding[]): Counts => ({ errors: fs.filter((f) => f.level === 'Error').length, warnings: fs.filter((f) => f.level === 'Warning').length });

/** The records a finding is about: its devices, and what its places to look at lead to. */
export function recordsOf(p: Project, f: Finding): Ref[] {
  const out = new Map<string, Ref>();
  const add = (kind: Kind, id: string | undefined) => { if (id) out.set(`${kind}:${id}`, { kind, id }); };
  const device = (name: string | undefined) => { const d = p.devices.find((x) => x.id === name); if (d) add('device', d.uid ?? d.id); };
  const bus = (name: string | undefined) => { const b = p.buses.find((x) => x.name === name); if (b) add('bus', b.id); };
  const message = (id: string | undefined) => { if (id && messageById(p, id)) add('message', id); };
  const signal = (id: string | undefined) => { if (id && signalById(p, id)) add('signal', id); };
  const shared = sharedRecords(p);
  for (const name of f.devices) device(name);
  for (const t of f.targets) {
    const r = p.realizations.find((x) => x.id === t.target?.realization);
    if (r) { message(r.messageId); bus(r.bus); }
    if (shared?.definitions.some((x) => x.id === t.target?.definition)) add('definition', t.target?.definition);
    if (shared?.interfaces.some((x) => x.id === t.target?.interface)) add('interface', t.target?.interface);
    signal(t.target?.signal); device(t.target?.publisher); device(t.target?.receiver);
    if (!t.param) continue;
    switch (t.screen) {
      case 'messages': case 'checks': message(t.param); break;
      case 'routing': message(t.param); bus(t.param); device(t.param); break;
      case 'buses': case 'code': case 'discretes': case 'analog': bus(t.param); break;
      case 'signals': case 'timing': case 'requirements': signal(t.param); break;
      case 'devices': case 'connectors': case 'software': device(t.param); break;
      case 'topology': bus(t.param); device(t.param); message(t.param); break;
      default: break;
    }
  }
  return [...out.values()];
}

/** Worked out from the checks. Findings that a decision accepts are not counted, as on the Checks screen. */
export function indexFindings(p: Project, report = runChecks(p)): FindingIndex {
  const open = sortFindings(report, p.dispositions).open.filter((f) => f.level === 'Error' || f.level === 'Warning');
  const records = new Map<string, { ref: Ref; findings: Finding[] }>();
  for (const f of open) {
    for (const ref of recordsOf(p, f)) {
      const at = records.get(keyOf(ref)) ?? { ref, findings: [] };
      at.findings.push(f);
      records.set(keyOf(ref), at);
    }
  }
  const byRecord = new Map([...records].map(([key, { findings }]) => [key, { ...tally(findings), first: findings.find((f) => f.level === 'Error')?.id ?? findings[0].id }]));
  const kinds = new Map<Kind, Map<string, Finding>>();
  for (const { ref, findings } of records.values()) {
    const seen = kinds.get(ref.kind) ?? new Map<string, Finding>();
    for (const f of findings) seen.set(f.id, f);
    kinds.set(ref.kind, seen);
  }
  return { byRecord, byKind: new Map([...kinds].map(([k, m]) => [k, tally([...m.values()])])), total: tally(open) };
}

/** "2 errors, 1 warning": words as well as figures, so that the colour is never the only sign. */
export function countText({ errors, warnings }: Counts): string {
  return [errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '', warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : ''].filter(Boolean).join(', ');
}
