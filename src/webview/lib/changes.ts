import { designOf } from '../../storage/migrate';
import { DESIGN_KEYS, referenceProblems } from '../../storage/validate';
import type { Design, Project, Revision } from '../model/types';
import { designSum, findRevision, heads, newIdentity, nextRevision } from './commits';
import { applyChanges, changeId, diff, keyOf, revertChanges, valueAt, type Change } from './diff';
import { boundsProblems } from './encoding';
import { standingOf, type Standing } from './people';
import { overlaps } from './layout';
import { retiredInUse } from './routing';
import { keepRemoved } from './usedIds';
import { withBusTypes } from './protocols';
import { migrateCanFd } from './protocols/migrateCanFd';

/**
 * Pending changes are the difference between the design as last committed and
 * the working copy. Nothing lists them by hand, so they cannot be wrong.
 */

export type Collection = keyof Design;

/** The changes to one record: a signal, a message's routing, one mapping. */
export interface ChangedItem {
  /** "signals/ICD-SIG-0611" */
  key: string;
  collection: Collection;
  id: string;
  name: string;
  kind: 'added' | 'modified' | 'removed';
  changes: Change[];
}

const KIND: Record<Collection, string> = {
  signals: 'Signal', subsystems: 'Subsystem', messages: 'Message', devices: 'Device', buses: 'Bus', realizations: 'Realization', roles: 'Routing',
  mappings: 'Software mapping', discreteLinks: 'Discrete link', connectors: 'Connector', connectorTypes: 'Connector type', samplingMethods: 'Sampling method', deviceTypes: 'LRU type', busTypes: 'Bus type',
};
/** A newer version may have recorded changes to a collection that has no name here. */
export const kindLabel = (c: Collection) => KIND[c] ?? c;

function nameOf(d: Design, collection: Collection, id: string): string | undefined {
  switch (collection) {
    case 'signals': return d.signals.find((s) => s.id === id)?.name;
    case 'messages': return d.messages.find((m) => m.id === id)?.name;
    case 'roles': return d.messages.find((m) => m.id === id)?.name;
    case 'subsystems': return d.subsystems.find((s) => s.id === id)?.name;
    case 'buses': return d.buses.find((b) => b.id === id)?.name;
    case 'realizations': {
      const r = d.realizations.find((x) => x.id === id);
      return r && `${d.messages.find((m) => m.id === r.messageId)?.name ?? r.messageId} on ${r.bus}`;
    }
    case 'mappings': {
      const [device, signalId] = id.split('|');
      return `${d.signals.find((s) => s.id === signalId)?.name ?? signalId} in ${device}`;
    }
    case 'connectors': return id.replace('|', ' ');
    default: return undefined;
  }
}

export function groupChanges(before: Design, after: Design, changes: Change[]): ChangedItem[] {
  const out = new Map<string, ChangedItem>();
  for (const c of changes) {
    const collection = c.path[0] as Collection;
    const id = c.path[1] ?? '';
    const key = id ? `${collection}/${id}` : collection;
    let item = out.get(key);
    if (!item) {
      const whole = c.path.length === 2;
      item = {
        key, collection, id, name: (id && (nameOf(after, collection, id) ?? nameOf(before, collection, id))) || id || `All ${kindLabel(collection).toLowerCase()} records`,
        kind: whole && c.before === undefined ? 'added' : whole && c.after === undefined ? 'removed' : 'modified', changes: [],
      };
      out.set(key, item);
    }
    item.changes.push(c);
  }
  return [...out.values()];
}

/**
 * Only of what is known here. The committed design may hold more, from a newer
 * version; the working copy never does, and that is not a removal.
 */
export const pendingChanges = (p: Project): Change[] => diff(designOf(p.committed as Project), designOf(p));
export const pendingItems = (p: Project): ChangedItem[] => groupChanges(p.committed, designOf(p), pendingChanges(p));

/** Field path within the record: "frames › ICD-PHY-0301-F1 › rateHz". */
export const fieldOf = (c: Change) => channelField(c.path) ?? (c.path.slice(2).join(' › ') || 'Whole record');

/** A figure of an analog channel, by the end it belongs to: "ICD-PHY-0308-A1 · DCU · converter.bits". */
function channelField([collection, , list, id, ...rest]: string[]): string | undefined {
  if (collection !== 'realizations' || list !== 'channels' || !id) return undefined;
  const [end, field] = rest[0] === 'receivers' && rest[1] ? [rest[1], rest.slice(2)] : rest[0] === 'source' ? ['source', rest.slice(1)] : ['', rest];
  return [id, end, field.join('.')].filter(Boolean).join(' · ');
}

export function showValue(v: unknown): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v === '' ? '(blank)' : v;
  if (typeof v !== 'object' || v === null) return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) return v.join(', ') || '(empty)';
  return JSON.stringify(v, null, 1);
}

/** Problems a version of the design has in itself: dangling references, retired signals still in a message, and fields that collide. */
const problemsOf = (d: Design): Set<string> => withBusTypes(d.busTypes, () => new Set([
  ...referenceProblems(d).map((x) => `${x.item}: ${x.text}`),
  ...retiredInUse(d).map((x) => `${x.message.id}: Holds ${x.signal.name} (${x.signal.id}), which is retired.`),
  ...d.realizations.flatMap((r) => r.frames.flatMap((f) => {
    const bus = d.buses.find((b) => b.name === r.bus);
    return [...(f.layout ? overlaps(f.layout).map(([a, b]) => `${f.id}: ${a.name} and ${b.name} overlap.`) : []), ...(bus ? boundsProblems(bus, f).map((t) => `${f.id}: ${t}`) : [])];
  })),
]));

export interface Coupling {
  /** Changes that have to go with the selected ones. */
  extra: string[];
  /** What would be broken without them. */
  reasons: string[];
}

/** The version that results from committing (or discarding) some of the pending changes. */
function outcome(p: Project, ids: Set<string>, how: 'commit' | 'discard'): Design {
  const all = pendingChanges(p);
  const chosen = all.filter((c) => ids.has(changeId(c)));
  if (how === 'commit') return applyChanges(p.committed, chosen, designOf(p));
  // Discarding a change leaves the committed version plus the changes that were kept.
  return applyChanges(designOf(p.committed as Project), all.filter((c) => !ids.has(changeId(c))), designOf(p));
}

/** Finds which other pending changes the selected ones cannot be separated from. */
export function coupled(p: Project, selected: string[], how: 'commit' | 'discard'): Coupling {
  const allowed = new Set([...problemsOf(p.committed), ...problemsOf(p)]);
  const broken = (ids: Set<string>) => [...problemsOf(outcome(p, ids, how))].filter((x) => !allowed.has(x));
  const ids = new Set(selected);
  let left = broken(ids);
  const reasons = left;
  const others = pendingItems(p).map((i) => i.changes.map(changeId)).filter((x) => x.some((id) => !ids.has(id)));
  while (left.length) {
    // The record whose changes mend most, taken whole.
    const ranked = others.filter((x) => x.some((id) => !ids.has(id))).map((x) => ({ x, left: broken(new Set([...ids, ...x])) })).sort((a, b) => a.left.length - b.left.length);
    if (!ranked.length) break;
    ranked[0].x.forEach((id) => ids.add(id));
    left = ranked[0].left;
  }
  return { extra: [...ids].filter((id) => !selected.includes(id)), reasons };
}

export interface CommitInfo {
  message: string;
  author: string;
  /** ISO date and time. */
  date: string;
  request?: string;
}

/** Moves the selected changes into the committed design and records them. */
export function commitChanges(p: Project, ids: string[], info: CommitInfo): Project {
  const chosen = new Set(ids);
  const changes = pendingChanges(p).filter((c) => chosen.has(changeId(c)));
  if (!changes.length || !info.message.trim() || !info.author.trim()) return p;
  const request = info.request?.trim();
  const made = { parents: heads(p.history), message: info.message.trim(), author: info.author.trim(), date: info.date, ...(request ? { request } : {}), changes };
  const committed = outcome(p, chosen, 'commit');
  const revision: Revision = { rev: nextRevision(p.history), id: newIdentity(made), ...made, design: designSum(committed) };
  return { ...p, committed, history: [revision, ...p.history], commitDraft: '' };
}

/** Puts the selected values back to what was last committed. */
export function discardChanges(p: Project, ids: string[]): Project {
  const design = outcome(p, new Set(ids), 'discard');
  const next: Project = { ...p, ...design };
  if (design.samplingMethods === undefined) delete next.samplingMethods;
  if (design.deviceTypes === undefined) delete next.deviceTypes;
  if (design.busTypes === undefined) delete next.busTypes;
  return keepRemoved(p, next);
}

/**
 * The committed design as it was at a revision, by ID or by a label only one
 * has. Undefined when a later revision did not record its changes.
 */
export function designAt(p: Project, ref: string): Design | undefined {
  const at = findRevision(p.history, ref);
  let d = p.committed;
  for (const [i, h] of p.history.entries()) {
    if (i === at) return d;
    if (!h.changes) return undefined;
    d = revertChanges(d, h.changes);
  }
  return undefined;
}

/** Revisions that touched a record, newest first. Matches its ID or key, or a name containing the text. */
export function historyOf(p: Project, query: string): Revision[] {
  const q = query.trim().toLowerCase();
  if (!q) return p.history;
  return p.history.filter((h) => h.changes?.some((c) => {
    const value = (c.after ?? c.before) as { name?: unknown } | undefined;
    const name = nameOf(p, c.path[0] as Collection, c.path[1] ?? '') ?? nameOf(p.committed, c.path[0] as Collection, c.path[1] ?? '') ?? (typeof value?.name === 'string' ? value.name : '');
    return (c.path[1] ?? '').toLowerCase().includes(q) || name.toLowerCase().includes(q);
  }));
}

/** Items found by ID or name, removed ones included, with who last saved each. */
export function markedItems(p: Project, saved: Project, query: string): { key: string; collection: Collection; name: string; standing: Standing }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const ids = DESIGN_KEYS.flatMap((c): [Collection, string][] => {
    const held: unknown = p[c];
    return Array.isArray(held) ? held.flatMap((x) => { const k = keyOf(c, x); return k === undefined ? [] : [[c, k] as [Collection, string]]; }) : Object.keys(held ?? {}).map((k) => [c, k]);
  });
  const gone = Object.entries(saved.lastChanged ?? {}).filter(([k, m]) => m.content === undefined && k.includes('/')).map(([k]): [Collection, string] => [k.slice(0, k.indexOf('/')) as Collection, k.slice(k.indexOf('/') + 1)]).filter(([c]) => c in KIND);
  const all = new Map([...ids, ...gone].map(([c, id]) => [`${c}/${id}`, [c, id] as const]));
  return [...all].map(([key, [collection, id]]) => ({ key, collection, id, name: nameOf(p, collection, id) ?? nameOf(p.committed, collection, id) ?? id }))
    .filter((x) => x.id.toLowerCase().includes(q) || x.name.toLowerCase().includes(q))
    .map(({ id, ...x }) => ({ ...x, standing: standingOf(p, saved, [x.collection, id]) }));
}

export function compareDesigns(before: Design, after: Design): ChangedItem[] {
  // Either side may be a whole project; only its design is compared.
  // A baseline is kept as it was released, so its buses are read as those of an older folder are.
  const [a, b] = [before, after].map((d) => { const x = designOf(d as Project); return { ...x, buses: x.buses.map(migrateCanFd) }; });
  return groupChanges(a, b, diff(a, b));
}

export type Nature = 'Added or removed' | 'Routing' | 'Encoding' | 'Rate and timing' | 'Software' | 'Hardware' | 'Definition' | 'Documentation';

const DOCUMENTATION = new Set(['description', 'title', 'rateNote', 'note', 'detail', 'color', 'summary', 'tickNote', 'colLeft', 'colRight', 'diagram', 'request']);
const TIMING = new Set(['rateHz', 'latencyMs', 'onChange', 'bandwidthHz', 'sampling', 'jitterMs', 'priority', 'bitRate', 'loadLimitPct', 'settings']);

/** Delay terms and rates of an analog channel. Whatever else it holds decides what a voltage or a code means. */
const ANALOG_TIMING = new Set(['updateRateHz', 'sampleRateHz', 'transferMs', 'convertMs', 'settleMs', 'responseMs', 'muxMs', 'acquireMs', 'delayMs', 'trigger', 'channelsInScan']);
function analogNature(rest: string[]): Nature {
  if (rest.includes('pins') || rest.includes('port')) return 'Hardware';
  if (rest.some((x) => x === 'description' || x === 'ref')) return 'Documentation';
  return rest.some((x) => ANALOG_TIMING.has(x)) ? 'Rate and timing' : 'Encoding';
}

/** What kind of change this is, which decides who has to act on it. */
export function natureOf(c: Change): Nature {
  const [collection, , ...rest] = c.path;
  if (collection === 'realizations' && rest[0] === 'channels') return rest.length < 3 ? 'Added or removed' : rest[2] === 'receivers' && rest.length < 5 ? 'Added or removed' : analogNature(rest);
  const field = rest.find((x) => DOCUMENTATION.has(x) || TIMING.has(x));
  if (field && DOCUMENTATION.has(field)) return 'Documentation';
  if (collection === 'roles') return 'Routing';
  if (collection === 'mappings') return 'Software';
  if (collection === 'connectors' || collection === 'connectorTypes' || collection === 'discreteLinks') return 'Hardware';
  if (collection === 'samplingMethods' || (collection === 'busTypes' && rest.length)) return 'Rate and timing';
  // A frame that comes or goes is a word on the bus, not a change to how one is encoded.
  if (rest.length === 0 || (collection === 'realizations' && rest.length === 2 && rest[0] === 'frames')) return 'Added or removed';
  if (field) return 'Rate and timing';
  switch (collection) {
    case 'signals': return rest[0] === 'retiredBy' || rest[0] === 'replaces' ? 'Added or removed' : rest[0] === 'name' || rest[0] === 'requirements' ? 'Definition' : 'Encoding';
    case 'messages': return rest[0] === 'signalIds' ? 'Routing' : 'Definition';
    case 'realizations': return rest[0] === 'bus' || rest[0] === 'messageId' ? 'Routing' : 'Encoding';
    case 'devices': return rest[0] === 'ports' ? 'Routing' : 'Definition';
    default: return 'Definition';
  }
}

export { nextRevision, valueAt };
