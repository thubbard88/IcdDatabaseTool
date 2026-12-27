import { readDesign, type AnyDesign } from './stored/records';
import type { Signal } from './model/types';
import { natureOf, shownId, type ChangedItem, type ChangedRow } from './changes';
import { same, type Change } from './diff';
import { inTableOrder, tableOf } from './fieldWords';
import { sourceNeedId } from './sourceNeeds';
import { impactDevices, inRank, type Impact, type ImpactRow } from './impact';

/**
 * A replaced signal as one change. Stored it is two: the old one is retired, and
 * another is there. What is ticked and committed are still those stored changes.
 */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What the pair itself says, so that it is no difference between the two. */
const LINEAGE: ReadonlySet<string> = new Set(['id', 'replaces', 'retiredBy']);

/** By the ID of a signal that was replaced between the two versions, the signal that took its place in the end. */
export function replacedBetween(before: AnyDesign, after: AnyDesign): Map<string, { old: Signal; now: Signal }> {
  const [was, is] = [before, after].map((d) => new Map([...readDesign(d).signals].reverse().map((s) => [s.id, s] as const)));
  const out = new Map<string, { old: Signal; now: Signal }>();
  for (const [id, old] of was) {
    let now = is.get(id);
    for (const seen = new Set<string>(); now?.retiredBy && !seen.has(now.id);) {
      seen.add(now.id);
      const next = is.get(now.retiredBy);
      now = next && !was.has(next.id) && next.replaces === now.id ? next : undefined;
    }
    if (now && now.id !== id) out.set(id, { old, now });
  }
  return out;
}

/** What happened to an item, and its ID, with that of the signal that took its place. */
export const kindOfItem = (i: ChangedItem) => (i.replacedBy ? 'replaced' : i.kind);
export const idsOf = (i: ChangedItem): string => `${shownId(i)}${i.replacedBy ? ` by ${i.replacedBy}` : ''}`;
export const ITEM_TONE = { added: 'ok', modified: 'warn', removed: 'error', replaced: 'warn' } as const;

/** The fields in which two records differ, in the order in which they are shown elsewhere. */
function differences(collection: 'signals' | 'mappings' | 'sourceNeeds', id: string, was: object, is: object, ids: string[], skip: ReadonlySet<string> = new Set()): ChangedRow[] {
  const [a, b] = [was, is] as Record<string, unknown>[];
  return inTableOrder(tableOf(collection), [...new Set([...Object.keys(a), ...Object.keys(b)])]).filter((k) => !skip.has(k) && !same(a[k], b[k])).map((field): ChangedRow => {
    const change: Change = { path: [collection, id, field], ...(a[field] === undefined ? {} : { before: a[field] }), ...(b[field] === undefined ? {} : { after: b[field] }) };
    return { ...change, key: change.path.join('/'), field, nature: natureOf(change), ids };
  });
}

const differing = (x: { old: Signal; now: Signal }, ids: string[]) => differences('signals', x.old.id, x.old, x.now, ids, LINEAGE);

/** Items with each replaced signal as one of them, and each software mapping and need for sources that went from the old signal to the new one. */
export function joinReplaced(items: ChangedItem[], before: AnyDesign, after: AnyDesign): ChangedItem[] {
  if (!items.some((i) => i.collection === 'signals' && i.kind === 'added')) return items;
  const replaced = replacedBetween(before, after);
  if (!replaced.size) return items;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const gone = new Set<ChangedItem>();
  const instead = new Map<ChangedItem, ChangedItem>();
  const join = (item: ChangedItem, others: ChangedItem[], as: (ids: string[]) => Pick<ChangedItem, 'rows'> & Partial<ChangedItem>) => {
    const all = [item, ...others];
    const { rows, ...more } = as([...new Set(all.flatMap((x) => x.rows.flatMap((r) => r.ids)))]);
    others.forEach((x) => gone.add(x));
    instead.set(item, { ...item, kind: 'modified', changes: all.flatMap((x) => x.changes), rows, stored: all.flatMap((x) => x.rows), ...more });
  };
  const successors = new Map(readDesign(after).signals.map((s) => [s.id, s.retiredBy]));
  for (const [id, pair] of replaced) {
    const item = byKey.get(`signals/${id}`);
    const chain: ChangedItem[] = [];
    for (let x = successors.get(id); x; x = x === pair.now.id ? undefined : successors.get(x)) { const next = byKey.get(`signals/${x}`); if (next) chain.push(next); }
    // One that was committed by itself before has nothing left to be shown with.
    if (!item || !chain.length) continue;
    join(item, chain, (ids) => ({ rows: differing(pair, ids), name: pair.now.name, replacedBy: pair.now.id }));
  }
  for (const item of items) {
    if (item.collection !== 'mappings' || item.kind !== 'removed') continue;
    const [device, signal, ...source] = item.id.split('|');
    const pair = replaced.get(signal);
    const other = pair && byKey.get(`mappings/${[device, pair.now.id, ...source].join('|')}`);
    const [was, is] = [item.rows[0]?.before, other?.rows[0]?.after];
    if (!other || other.kind !== 'added' || item.rows.length !== 1 || other.rows.length !== 1 || !isRecord(was) || !isRecord(is)) continue;
    join(item, [other], (ids) => ({ key: other.key, id: other.id, label: other.label, name: other.name, rows: differences('mappings', other.id, was, is, ids) }));
  }
  for (const item of items) {
    const was = item.collection === 'sourceNeeds' && item.kind === 'removed' ? item.changes[0]?.before : undefined;
    const pair = isRecord(was) ? replaced.get(String(was.signalId)) : undefined;
    const other = pair && byKey.get(`sourceNeeds/${sourceNeedId(pair.now.id, String((was as Record<string, unknown>).receiver))}`);
    const [before, after] = [item.rows[0]?.before, other?.rows[0]?.after];
    if (!other || other.kind !== 'added' || item.rows.length !== 1 || other.rows.length !== 1 || !isRecord(before) || !isRecord(after)) continue;
    join(item, [other], (ids) => ({ key: other.key, id: other.id, label: other.label, name: other.name, rows: differences('sourceNeeds', other.id, before, after, ids, new Set(['id'])) }));
  }
  return items.flatMap((i) => (gone.has(i) ? [] : [instead.get(i) ?? i]));
}

/** The paths of a replaced signal, each once: what it was with the old signal and what it is with the new one. */
export function joinPaths(impact: Impact, before: AnyDesign, after: AnyDesign): Impact {
  const replaced = new Map([...replacedBetween(before, after).values()].map((x) => [x.now.id, x]));
  if (!replaced.size) return impact;
  const keyWith = (r: ImpactRow, signalId: string) => r.key.split('|').map((x, i) => (i === 2 ? signalId : x)).join('|');
  const removed = new Map(impact.rows.filter((r) => r.route === 'Removed').map((r) => [r.key, r]));
  const joined = new Set<ImpactRow>();
  const rows = inRank(impact.rows.map((r): ImpactRow => {
    const pair = r.route === 'Added' ? replaced.get(r.signalId) : undefined;
    const was = pair && removed.get(keyWith(r, pair.old.id));
    if (!pair || !was) return r;
    joined.add(was);
    const natures = [...new Set([...differing(pair, []).map((x) => x.nature), ...was.natures, ...r.natures])].filter((n) => n !== 'Added or removed');
    const moved = was.variable === r.variable ? '' : ` Variable was ${was.variable ?? 'not mapped'}.`;
    return { ...r, route: 'Retained', before: was.before, natures, why: `${pair.old.id} is replaced by ${pair.now.id}.${natures.length ? ` ${natures.join(', ')} changed.` : ''}${moved}`, action: r.unknown ? 'Unknown' : 'Update' };
  }).filter((r) => !joined.has(r)));
  return { ...impact, rows, devices: impactDevices(rows) };
}
