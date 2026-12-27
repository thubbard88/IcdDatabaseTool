import type { Configuration, Project } from '../../../core/model/types';
import { list } from '../routing';
import { allTargets, isBuiltIn } from './data';

/**
 * Configurations (docs/design/signal-bindings.md, section 6): what each LRU runs as, and which recorders are on.
 * An LRU that is not named takes the default. LRUs are named by permanent ID. lib/bindings/edit.ts changes them.
 */

export interface Choice {
  id: string;
  name: string;
}

const NOT_SOFTWARE: Choice[] = [{ id: 'hardware', name: 'Hardware' }, { id: 'off', name: 'Off' }];

/** What an LRU, or the default, can be set to. A retired target cannot be chosen. */
export const choices = (p: Project): Choice[] => [
  ...allTargets(p).filter((t) => t.kind !== 'observer' && !t.retired).map((t) => ({ id: t.id, name: t.name! })),
  ...NOT_SOFTWARE,
];

/** The words for a setting, also for one that can no longer be chosen. */
export function choiceName(p: Project, id: string): string {
  const other = NOT_SOFTWARE.find((x) => x.id === id);
  if (other) return other.name;
  const t = allTargets(p).find((x) => x.id === id);
  if (!t) return `${id} (gone)`;
  return t.retired ? `${t.name} (retired)` : t.kind === 'observer' ? `${t.name} (records only)` : t.name!;
}

export const targetGone = (p: Project, id: string): boolean => !NOT_SOFTWARE.some((x) => x.id === id) && !allTargets(p).some((t) => t.id === id);

export const runsAs = (c: Configuration, lru: string): string => c.lrus[lru] ?? c.default;

/** The entries with these LRUs set, or back at the default where no setting is given. */
export function withSetting(c: Configuration, lrus: readonly string[], setting: string | undefined): Configuration['lrus'] {
  const next = { ...c.lrus };
  for (const lru of lrus) {
    if (setting === undefined) delete next[lru];
    else next[lru] = setting;
  }
  return next;
}

export interface LruEntry {
  /** Permanent ID. */
  id: string;
  name: string;
  title: string;
  /** Absent where the LRU takes the default. */
  own?: string;
  /** The configuration names it and the design does not have it. */
  gone?: boolean;
}

/** Every LRU of the design, after those the configuration names that are not in it. */
export function lruEntries(p: Project, c: Configuration): LruEntry[] {
  const here = p.devices.map((d): LruEntry => ({ id: d.uid ?? d.id, name: d.id, title: d.title, own: c.lrus[d.uid ?? d.id] }));
  const gone = Object.keys(c.lrus).filter((id) => !here.some((x) => x.id === id)).sort();
  return [...gone.map((id): LruEntry => ({ id, name: id, title: 'Not in this design', own: c.lrus[id], gone: true })), ...here];
}

/** The recorders to list: those that can be switched on, and whatever the configuration has on, also if retired or gone. */
export function observerEntries(p: Project, c: Configuration): (Choice & { on: boolean; gone?: boolean })[] {
  const on = c.observers ?? [];
  const known = allTargets(p).filter((t) => t.kind === 'observer' && (!t.retired || on.includes(t.id)));
  const gone = on.filter((id) => !allTargets(p).some((t) => t.id === id));
  return [
    ...known.map((t) => ({ id: t.id, name: choiceName(p, t.id).replace(/ \(records only\)$/, ''), on: on.includes(t.id) })),
    ...gone.map((id) => ({ id, name: `${id} (gone)`, on: true, gone: true })),
  ];
}

/** The key of the column of a target. Those built in have the keys of lib/bindings/columns.ts. */
const columnKey = (target: string): string => ({ 'ICD-TGT-0001': 'fsw', 'ICD-TGT-0002': 'simulation' })[target] ?? target;

/** What the heads of the columns say of one LRU in a configuration, by the key of the column. */
export function columnMarks(c: Configuration | undefined, lru: string): Record<string, string> {
  if (!c) return {};
  return Object.fromEntries([...(c.observers ?? []).map((id) => [columnKey(id), 'Records']), [columnKey(runsAs(c, lru)), 'Runs here']]);
}

/** "FCC-A runs as Bench HIL. FTI records." */
export function runsText(p: Project, c: Configuration, lru: { id: string; name: string }): string {
  const x = runsAs(c, lru.id);
  const is = x === 'hardware' ? 'is real hardware' : x === 'off' ? 'is off' : `runs as ${choiceName(p, x)}`;
  const on = observerEntries(p, c).filter((o) => o.on).map((o) => o.name);
  return `${lru.name} ${is}.${on.length ? ` ${list(on)} ${on.length === 1 ? 'records' : 'record'}.` : ''}`;
}

/**
 * How an endpoint stands to one LRU, over every configuration that uses it: one of them `runs` the LRU as the endpoint, or
 * none does, and the LRU is `hardware`, `off` or run as an `other` endpoint in them. An endpoint that no configuration uses
 * is `unused`, as one that was just added: it takes names at every LRU. So does Flight software, whose names are part of
 * the ICD, and a recorder.
 */
export type Standing = 'runs' | 'hardware' | 'off' | 'other' | 'unused';
export function standingAt(p: Project, target: string, lru: string): Standing {
  const t = allTargets(p).find((x) => x.id === target);
  if (!t || isBuiltIn(target) || t.kind === 'observer') return 'runs';
  const uses = (p.configurations ?? []).filter((c) => p.devices.some((d) => runsAs(c, d.uid ?? d.id) === target));
  if (!uses.length) return 'unused';
  const as = uses.map((c) => runsAs(c, lru));
  return as.includes(target) ? 'runs' : as.includes('hardware') ? 'hardware' : as.includes('off') ? 'off' : 'other';
}
