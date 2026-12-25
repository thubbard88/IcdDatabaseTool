import type { Project, SignalBinding, SoftwareMapping, Target } from '../../../model/types';
import { mappingFor, severalSources } from '../../sources';
import type { Bound, Kind } from './convert';
import { compare, type Add } from './diagnostics';
import { keyOf, type Value } from './values';

/** Step 4: the binding of one value. Flight software and Simulation are found with mappingFor, all others by key. */

const FLIGHT = 'ICD-TGT-0001';
const SIMULATION = 'ICD-TGT-0002';

export interface Found {
  bound: Bound;
  kind: Kind;
  /** The binding's ID, or what stands for it. */
  id: string;
  /** The variable of the design that it is. Two values can share one. */
  mapping?: SoftwareMapping;
}

export type Index = Map<string, SignalBinding[]>;
const indexKey = (target: string, value: string): string => JSON.stringify([target, value]);

/** Indexed once. Of two for one value the one with the lowest ID counts, whatever the order of the files. */
export function indexBindings(bindings: readonly SignalBinding[]): Index {
  const out: Index = new Map();
  for (const b of bindings) {
    // A field that a newer version knows is not the value.
    if ((b.field ?? 'value') !== 'value') continue;
    const key = indexKey(b.target, keyOf(b.device, b.signalId, b.subscriptionId));
    const own = out.get(key);
    if (own) own.push(b); else out.set(key, [b]);
  }
  for (const own of out.values()) if (own.length > 1) own.sort((a, b) => compare(a.id, b.id));
  return out;
}

export function findBinding(p: Project, v: Value, t: Target, index: Index, add: Add): Found | undefined {
  const cell = { lru: v.lru, signal: v.signal.id, subscription: v.subscription, target: t.id };
  const what = `${v.device.id}, ${v.signal.name}`;
  if (t.id === FLIGHT || t.id === SIMULATION) {
    const kind = t.id === FLIGHT ? 'flight' : 'simulation';
    // A value in several messages has one variable. Which message is asked first is by ID.
    for (const m of v.messages) {
      const mapping = mappingFor(p, v.device.id, v.signal.id, m.id);
      const path = kind === 'flight' ? mapping?.variable : mapping?.simulation;
      if (!mapping || !path) continue;
      if (v.subscription !== undefined && !mapping.subscriptionId && severalSources(p, v.device.id).has(m.id)) {
        add({ code: 'source-not-named', level: 'warning', record: v.signal.id, ...cell, message: `${what}: the ${t.name} variable names no source, and the LRU has several. Say which source it is for.` });
      }
      const id = [t.id, v.lru, v.signal.id, ...(v.subscription ? [v.subscription] : [])].join('/');
      return { kind, id, mapping, bound: { path, ...(kind === 'flight' ? { type: mapping.type, unit: mapping.unit } : { type: undefined }) } };
    }
    return undefined;
  }
  const own = index.get(indexKey(t.id, v.key));
  if (!own) return undefined;
  if (own.length > 1) {
    add({ code: 'duplicate-binding', level: 'error', record: own[1].id, ...cell, message: `${what} has ${own.length} bindings for ${t.name}: ${own.map((b) => b.path).join(' and ')}. Remove all but one.` });
  }
  return { kind: 'binding', id: own[0].id, bound: own[0] };
}
