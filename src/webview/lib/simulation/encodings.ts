import type { Bus, Project } from '../../../core/model/types';
import { hasWireFrames, wireFrames } from '../codec/wireFrames';
import type { Encoding } from './file';
import type { GapCode } from './gaps';

export type Described = Encoding | { code: GapCode; reasons: string[] };

/** The encoding of each frame of a bus by its ID, or why there is none. It is the description that the wire codecs are made from. A bus name that code cannot use does not matter here. */
export function encodingsOf(p: Project, bus: Bus): (frameId: string) => Described {
  if (!hasWireFrames(bus)) return () => ({ code: 'encoding-protocol', reasons: [] });
  const wire = wireFrames(p, bus.name);
  const open = (reasons: string[]): Described => ({ code: 'encoding', reasons });
  const all = new Map<string, Described>([
    ...wire.refused.map((r): [string, Described] => [r.frameId, open(r.reasons)]),
    ...wire.frames.map(({ frameId, name, protocol, bytes, extended, fields, label, parity, unused }): [string, Described] => [frameId, { name, protocol, bytes, ...(extended === undefined ? {} : { extended }), fields, ...(label ? { label } : {}), ...(parity ? { parity } : {}), unused }]),
  ]);
  return (id) => all.get(id) ?? open([]);
}
