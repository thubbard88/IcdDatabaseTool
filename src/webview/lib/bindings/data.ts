import type { Configuration, Project, SignalBinding, SoftwareMapping, SymbolList, Target } from '../../model/types';
import { checksum } from '../sha256';

/**
 * Integration data: targets, signal bindings and configurations, sections 5 and 6 of docs/design/signal-bindings.md.
 * It is saved and can be undone like the design, but is no part of it: not in its checksum, Changes, a commit, an
 * approval or a baseline. lib/bindings/edit.ts is the only place that changes it.
 */

export const INTEGRATION_KEYS = ['targets', 'signalBindings', 'configurations', 'symbolLists'] as const;
export type IntegrationKey = (typeof INTEGRATION_KEYS)[number];
export type Integration = Pick<Project, IntegrationKey>;

/** The targets that read the design. A project stores one of them only when it was renamed or reordered. */
export const BUILT_IN_TARGETS: readonly Required<Pick<Target, 'id' | 'key' | 'name' | 'kind' | 'names' | 'place'>>[] = [
  { id: 'ICD-TGT-0001', key: 'fsw', name: 'Flight software', kind: 'software', names: 'lru', place: 1 },
  { id: 'ICD-TGT-0002', key: 'sim', name: 'Simulation', kind: 'software', names: 'lru', place: 2 },
];
export const isBuiltIn = (id: string): boolean => BUILT_IN_TARGETS.some((t) => t.id === id);

/** Every target, those built in included, in the order of the columns. */
export function allTargets(p: Integration): Target[] {
  const stored = p.targets ?? [];
  const builtIn = BUILT_IN_TARGETS.map((b): Target => ({ ...b, ...stored.find((t) => t.id === b.id) }));
  return [...builtIn, ...stored.filter((t) => !isBuiltIn(t.id))].sort((a, b) => (a.place ?? 0) - (b.place ?? 0) || (a.id < b.id ? -1 : 1));
}

export const byId = <T extends { id: string }>(xs: readonly T[]): T[] => [...xs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The project with its lists by ID, and without a key for one that is empty: the form in which it is stored and read. */
export function tidied<P extends Integration>(p: P): P {
  const next: P = { ...p };
  for (const key of INTEGRATION_KEYS) {
    const list = next[key] as { id: string }[] | undefined;
    if (list?.length) (next as Record<string, unknown>)[key] = byId(list);
    else delete next[key];
  }
  return next;
}

/** Each list, empty where the project has none. */
export const listsOf = (p: Integration): Required<Integration> => ({ targets: p.targets ?? [], signalBindings: p.signalBindings ?? [], configurations: p.configurations ?? [], symbolLists: p.symbolLists ?? [] });

/** The bindings that are for a discrete: in place of the signal and the path, they name the discrete. */
export const ofDiscretes = (p: Integration): SignalBinding[] => (p.signalBindings ?? []).filter((b) => b.discreteId !== undefined);

/**
 * The one place that says which columns take discretes: undefined where one does, and else why it cannot. The names of
 * flight software and of the simulation are part of the design, whose format has no place for one of a discrete.
 */
export function noDiscretes(targetId: string): string | undefined {
  if (!isBuiltIn(targetId)) return undefined;
  return `A ${targetId === BUILT_IN_TARGETS[0].id ? 'flight software variable' : 'simulation signal'} of a discrete cannot be stored yet.`;
}

/** The bindings that are for a signal. */
export const ofSignals = (p: Integration): SignalBinding[] => {
  const all = p.signalBindings ?? [];
  return all.some((b) => b.discreteId !== undefined) ? all.filter((b) => b.discreteId === undefined) : all;
};

/** Whether a record says a path, or that it has none: what a version up to 0.0.28 does not know. */
export const saysPath = (x: { frameId?: unknown; port?: unknown; unassigned?: unknown; discreteId?: unknown }): boolean => [x.frameId, x.port, x.unassigned, x.discreteId].some((v) => v !== undefined);

/** What a variable says of its path beside the source, for whoever puts the record together anew. */
export const pathOf = (x: Pick<SoftwareMapping, 'frameId' | 'port' | 'unassigned'> | undefined): Pick<SoftwareMapping, 'frameId' | 'port' | 'unassigned'> => ({
  ...(x?.frameId === undefined ? {} : { frameId: x.frameId }), ...(x?.port === undefined ? {} : { port: x.port }), ...(x?.unassigned === undefined ? {} : { unassigned: x.unassigned }),
});

/** Whether there is anything that a storage without a place for integration data would lose. */
export const hasIntegration = (p: Integration & Pick<Project, 'integrationNewer'>): boolean => p.integrationNewer !== undefined || INTEGRATION_KEYS.some((k) => !!p[k]?.length);

/** SHA-256 of the integration data as canonical JSON, whatever order its lists are in. */
export function integrationChecksum(p: Integration): string {
  const lists = listsOf(p);
  // The lists of names only where there is one, so that the checksum of all else is as it was.
  const symbols = lists.symbolLists.length ? { symbolLists: byId<SymbolList>(lists.symbolLists) } : {};
  return checksum({ targets: byId<Target>(lists.targets), signalBindings: byId<SignalBinding>(lists.signalBindings), configurations: byId<Configuration>(lists.configurations), ...symbols });
}
