import type { DeviceType, Project } from '../../model/types';
import { definitionAt, type Address, type Missing } from '../eligibility';
import { placeOf } from '../frames';
import type { InterfaceInput, InterfaceRevision } from '../instances/types';
import { signalById } from '../lookup';
import { isPacked, lackingOn, type Sent } from './packings';

/**
 * How far a description is (#374). Only what the description itself says counts: no bus, installed LRU or receiver.
 * A supplier reference is optional, so its absence is never an error.
 */

/** Something that is wanting, under the message it is wanting in. Without `at` it has no place of its own. */
export interface Wanting { key: string; message: string; text: string; at?: Address }

export interface Progress {
  ports: number;
  sends: number;
  incomplete: number;
  needs: number;
  /** Inputs for which no message or no port is chosen. */
  openNeeds: InterfaceInput[];
  /** Signals that are sent in frames or words. */
  signals: number;
  unencoded: Wanting[];
  references: number;
  errors: Wanting[];
}

export function progressOf(p: Project, type: DeviceType | undefined, r: InterfaceRevision | undefined, sent: Sent[]): Progress {
  const errors = new Map<string, Wanting>();
  const unencoded = new Map<string, Wanting>();
  const signals = new Set<string>();
  const add = (message: string, m: Missing) => {
    const key = `${m.about} ${m.lacks} ${JSON.stringify(m.at)}`;
    if (!errors.has(key)) errors.set(key, { key, message, text: m.about ? `${m.about} ${m.lacks}` : m.lacks, at: m.at });
  };
  for (const s of sent) {
    const called = s.message ? `${s.message.name} ${s.message.label}` : s.output.definition;
    for (const id of s.unknown) errors.set(`port ${s.output.id} ${id}`, { key: `port ${s.output.id} ${id}`, message: called, text: `it names the port ${id}, which the part does not have` });
    if (!s.message) { errors.set(s.output.id, { key: s.output.id, message: called, text: 'it does not exist' }); continue; }
    const packed = s.ports.filter(isPacked);
    const physical = packed.length ? packed.flatMap((port) => lackingOn(p, s, port)) : s.packings.flatMap((x) => x.missing.filter((m) => m.layer === 'physical'));
    for (const m of [...s.logical, ...physical]) add(called, m);
    if (!packed.length) continue;
    for (const id of s.message.signalIds) {
      signals.add(id);
      const placed = packed.every((port) => s.packings.some((x) => x.ports.includes(port.id) && x.encoding.frames.some((f) => placeOf(f.layout, id))));
      if (placed) continue;
      const name = signalById(p, id)?.name ?? id;
      const at = physical.find((m) => m.field === 'position' && m.about === name)?.at ?? physical.find((m) => m.field === 'frame')?.at ?? definitionAt(p, s.message, 'frame');
      unencoded.set(id, { key: id, message: called, text: `${name} has no bits`, at });
    }
  }
  return {
    ports: type?.ports.length ?? 0, sends: sent.length, incomplete: sent.filter((s) => !s.complete).length,
    needs: r?.inputs.length ?? 0, openNeeds: r?.inputs.filter((i) => !i.accepts.length || !i.ports.length) ?? [],
    signals: signals.size, unencoded: [...unencoded.values()],
    references: new Set([r?.origin?.id, ...sent.map((s) => s.message?.origin?.id)].filter(Boolean)).size,
    errors: [...errors.values()],
  };
}
