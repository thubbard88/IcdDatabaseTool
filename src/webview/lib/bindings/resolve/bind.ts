import type { Project, SignalBinding, SoftwareMapping, Target } from '../../../../core/model/types';
import { deviceById } from '../../lookup';
import { severalSources } from '../../sources';
import { placeRecords, type NameRecord, type Place, type SignalPath } from '../paths';
import type { Bound, Kind } from './convert';
import { compare, type Add } from './diagnostics';
import { calledAt, idOf, pathCell, type Value } from './values';
import { signalVariables } from '../../discreteVariables';

/**
 * Step 4: the binding of one path. Where a record belongs is worked out in paths.ts, for the variables of the design and
 * for signal bindings alike. The name of another path is never given.
 */

export const FLIGHT = 'ICD-TGT-0001';
export const SIMULATION = 'ICD-TGT-0002';

export interface Found {
  bound: Bound;
  kind: Kind;
  /** The binding's ID, or what stands for it. */
  id: string;
  /** What a diagnostic is about: the binding, or for a variable of the design the signal. */
  record: string;
  /** Only of a signal binding. */
  binding?: SignalBinding;
  /** A variable of the design that says no source. */
  open?: boolean;
}

/** A name that is on no path. */
export interface Loose {
  target: string;
  /** As Found.record. */
  record: string;
  /** What the target calls it. */
  name: string;
  /** The permanent ID of the LRU. */
  lru: string;
  signal: string;
  /** As the record says it. */
  of: NameRecord;
  place: Exclude<Place, { at: 'path' }>;
  /** Only of a signal binding. */
  binding?: SignalBinding;
}

export interface Names {
  /** Those of a target at a path. Several only after a merge. The first counts, whatever the order of the files. */
  at: (target: string, path: SignalPath) => Found[];
  /** Those of a target that could be for a path, and that nobody has assigned. */
  waiting: (target: string, path: SignalPath) => Loose[];
  loose: Loose[];
}

/** A field that a newer version knows is not the value. */
export const isValue = (b: SignalBinding): boolean => (b.field ?? 'value') === 'value';
const isDesign = (target: string) => target === FLIGHT || target === SIMULATION;
const nameIn = (target: string, m: SoftwareMapping) => (target === FLIGHT ? m.variable : m.simulation);

/** Every name of the design and of the integration data, placed once. */
export function namesIn(p: Project, bindings: readonly SignalBinding[]): Names {
  const own = placeRecords(p, bindings);
  const design = placeRecords(p, signalVariables(p));
  const loose: Loose[] = [
    ...own.off.map(({ record: b, place }): Loose => ({ target: b.target, record: b.id, name: b.path, lru: b.device, signal: b.signalId, of: b, place, binding: b })),
    ...[FLIGHT, SIMULATION].flatMap((target) => design.off.flatMap(({ record: m, place }): Loose[] => {
      const name = nameIn(target, m);
      const device = deviceById(p, m.device);
      return name ? [{ target, record: m.signalId, name, lru: device ? idOf(device) : m.device, signal: m.signalId, of: m, place }] : [];
    })),
  ].sort((a, b) => compare(a.target, b.target) || compare(a.record, b.record) || compare(a.name, b.name));
  const waiting = new Map<string, Loose[]>();
  for (const x of loose) {
    if (x.binding && !isValue(x.binding)) continue;
    for (const { key } of 'choices' in x.place ? x.place.choices : []) {
      const at = JSON.stringify([x.target, key]);
      const same = waiting.get(at);
      if (same) same.push(x); else waiting.set(at, [x]);
    }
  }
  return {
    loose,
    waiting: (target, path) => waiting.get(JSON.stringify([target, path.key])) ?? [],
    at: (target, path) => {
      if (!isDesign(target)) {
        return (own.on.get(path.key) ?? []).filter((b) => b.target === target && isValue(b)).sort((a, b) => compare(a.id, b.id))
          .map((b) => ({ kind: 'binding', id: b.id, record: b.id, bound: b, binding: b }));
      }
      const kind = target === FLIGHT ? 'flight' : 'simulation';
      const id = [target, path.device, path.signalId, path.subscriptionId, path.frameId, path.port].filter((x) => x !== undefined).join('/');
      // As mappingFor in sources.ts has it: one that says the path itself goes before one from before.
      return (design.on.get(path.key) ?? []).filter((m) => nameIn(target, m))
        .sort((a, b) => Number(a.frameId === undefined) - Number(b.frameId === undefined) || compare(nameIn(target, a)!, nameIn(target, b)!))
        .map((m) => ({ kind, id, record: m.signalId, open: !m.subscriptionId, bound: { path: nameIn(target, m)!, ...(kind === 'flight' ? { type: m.type, unit: m.unit } : { type: undefined }) } }));
    },
  };
}

/** The binding of one path, and what is wrong with there being it. */
export function findBinding(p: Project, v: Value, path: SignalPath, t: Target, names: Names, add: Add): Found | undefined {
  const all = names.at(t.id, path);
  if (!all.length) return undefined;
  const cell = { ...pathCell(path), target: t.id };
  const what = calledAt(p, v, path);
  if (all.length > 1) {
    add({ code: 'duplicate-binding', level: 'error', record: all[1].record, ...cell, message: `${what} has ${all.length} bindings for ${t.name}: ${all.map((x) => x.bound.path).join(' and ')}. Remove all but one.` });
  }
  if (all[0].open && path.subscriptionId !== undefined && severalSources(p, v.device.id).has(path.messageId)) {
    add({ code: 'source-not-named', level: 'warning', record: v.signal.id, ...cell, message: `${what}: the ${t.name} variable names no source, and the LRU has several. Say which source it is for.` });
  }
  return all[0];
}
