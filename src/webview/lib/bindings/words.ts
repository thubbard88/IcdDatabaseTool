import type { Configuration, Project, SignalBinding, SymbolList, Target } from '../../../core/model/types';
import { localDay } from '../day';
import { same } from '../diff';
import { list, plural } from '../routing';
import { HOW } from './endpoints';
import { allTargets, INTEGRATION_KEYS, type IntegrationKey } from './data';

/* Integration data in words: the names of its records, and what of it is not saved. */

export const KIND_WORD: Record<IntegrationKey, string> = { signalBindings: 'Signal binding', targets: 'Software endpoint', configurations: 'Configuration', symbolLists: 'List of names' };

type Rec = SignalBinding | Target | Configuration | SymbolList;
const lruName = (p: Project, id: string) => {
  // Named, as screens have it, an LRU has its name in id; as stored, its ID.
  const d = p.devices.find((x) => (x.uid ?? x.id) === id) as { id: string; name?: string } | undefined;
  return d?.name ?? d?.id ?? id;
};
const targetName = (p: Project, id: string) => allTargets(p).find((t) => t.id === id)?.name ?? id;
/** `hardware`, `off` or the name of an endpoint. */
const runs = (p: Project, x: string) => (x === 'hardware' || x === 'off' ? x : targetName(p, x));

/** "FCC-A · Calibrated Airspeed · Bench HIL" for a binding, and its name for an endpoint or configuration. */
export function recordName(projects: Project[], key: IntegrationKey, id: string): string {
  for (const p of projects) {
    const x = key === 'targets' ? allTargets(p).find((t) => t.id === id) : p[key]?.find((r) => r.id === id);
    if (!x) continue;
    // The ID of a list of names is that of its endpoint.
    if (key === 'symbolLists') return targetName(p, id);
    if (key !== 'signalBindings') return (x as Target | Configuration).name ?? id;
    const b = x as SignalBinding;
    return [lruName(p, b.device), b.discreteId === undefined ? p.signals.find((s) => s.id === b.signalId)?.name ?? b.signalId : p.discreteLinks.flatMap((l) => l.discretes).find((x) => x.id === b.discreteId)?.name ?? b.discreteId, targetName(p, b.target)].join(' · ');
  }
  return id;
}

const FIELD: Record<string, string> = { device: 'LRU', signalId: 'signal', subscriptionId: 'source', frameId: 'frame', port: 'port', unassigned: 'not assigned to a path', discreteId: 'discrete', rateHz: 'rate', point: 'recorded from', via: 'path on the bus', lrus: 'LRUs', target: 'endpoint', file: 'file', read: 'read', symbols: 'names', names: 'how it runs', default: 'all other LRUs' };

function value(p: Project, field: string, v: unknown): string {
  if (v === undefined) return 'none';
  if (field === 'symbols') return plural((v as unknown[]).length, 'name');
  if (field === 'read') return localDay(v as string);
  if (field === 'device') return lruName(p, v as string);
  if (field === 'signalId') return p.signals.find((s) => s.id === v)?.name ?? String(v);
  if (field === 'target' || field === 'default') return runs(p, v as string);
  if (field === 'lrus') return Object.entries(v as Record<string, string>).map(([d, x]) => `${lruName(p, d)}: ${runs(p, x)}`).join(', ') || 'none';
  if (field === 'names') return HOW[v === 'target' ? 'target' : 'lru'];
  if (field === 'point') return v === 'variable' ? 'the variable inside the software' : 'the wire';
  if (field === 'via') return p.realizations.find((r) => r.id === v)?.bus ?? String(v);
  if (field === 'observers') return (v as string[]).map((x) => targetName(p, x)).join(', ');
  if (field === 'conversion') { const c = v as { scale: number; offset: number }; return `× ${c.scale} + ${c.offset}`; }
  if (field === 'sample') return typeof v === 'string' ? 'at each update' : `${(v as { rateHz: number }).rateHz} Hz`;
  if (Array.isArray(v)) return v.join(', ');
  return v === true ? 'yes' : String(v);
}

export interface Unsaved {
  key: IntegrationKey;
  id: string;
  kind: string;
  name: string;
  before?: string;
  after?: string;
}

/** The fields to show of one side: all of a record that was added or removed, and of one that was changed what differs. */
function side(p: Project, x: object | undefined, fields: string[]): string | undefined {
  if (!x) return undefined;
  return fields.map((f) => `${FIELD[f] ?? f}: ${value(p, f, (x as Record<string, unknown>)[f])}`).join(', ');
}
/** What the name of a record says already. */
const IN_NAME: Record<IntegrationKey, string[]> = { signalBindings: ['id', 'device', 'signalId', 'discreteId', 'target'], targets: ['id'], configurations: ['id'], symbolLists: ['id'] };

/** What of the integration data differs from what is saved, record by record. */
export function unsavedIntegration(saved: Project, working: Project): Unsaved[] {
  return (['signalBindings', 'targets', 'configurations', 'symbolLists'] satisfies IntegrationKey[]).flatMap((key) => {
    if (saved[key] === working[key]) return [];
    const was = new Map<string, Rec>((saved[key] ?? []).map((x) => [x.id, x]));
    const now = new Map<string, Rec>((working[key] ?? []).map((x) => [x.id, x]));
    return [...new Set([...now.keys(), ...was.keys()])].flatMap((id): Unsaved[] => {
      const [a, b] = [was.get(id), now.get(id)] as (Record<string, unknown> | undefined)[];
      if (same(a, b)) return [];
      const fields = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];
      const shown = a && b ? fields.filter((f) => !same(a[f], b[f])) : fields.filter((f) => !IN_NAME[key].includes(f));
      return [{ key, id, kind: KIND_WORD[key], name: recordName([working, saved], key, id), before: side(saved, a, shown), after: side(working, b, shown) }];
    });
  });
}

const MANY: Record<IntegrationKey, string> = { signalBindings: 'signal binding', targets: 'software endpoint', configurations: 'configuration', symbolLists: 'list of names' };
/** "3 signal bindings and 1 configuration" */
export function countedWords(unsaved: Unsaved[]): string {
  const counts = INTEGRATION_KEYS.map((k) => [k, unsaved.filter((x) => x.key === k).length] as const).sort(([a], [b]) => Object.keys(MANY).indexOf(a) - Object.keys(MANY).indexOf(b));
  return list(counts.filter(([, n]) => n).map(([k, n]) => k === 'symbolLists' ? plural(n, MANY[k], 'lists of names') : plural(n, MANY[k])));
}
/** "250 names from build_42.csv, read on 2026-12-26", where two people read one. */
export const listSaid = (x: SymbolList): string => `${plural(x.symbols.length, 'name')} from ${x.file}, read on ${localDay(x.read)}`;
/** "3 signal bindings and 1 configuration not saved" */
export const unsavedWords = (unsaved: Unsaved[]): string => `${countedWords(unsaved)} not saved`;
