import type { Project, SignalBinding } from '../../model/types';
import { list } from '../routing';
import { placesOf } from './places';
import type { ValueRow } from './rows';

/** The paths that an observer can read a value from, as far as Routing names them, and whether the one chosen is among them. */

export interface WirePath {
  /** The realization's ID, which `via` holds. */
  id: string;
  /** "CAN-A · ICD-PHY-0301-F1" */
  text: string;
}

export function wirePaths(p: Project, row: ValueRow): WirePath[] {
  const all = new Map<string, { bus: string; frames: Set<string> }>();
  for (const x of placesOf(p, row)) {
    const own = all.get(x.realization.id) ?? { bus: x.realization.bus, frames: new Set<string>() };
    all.set(x.realization.id, own);
    own.frames.add(x.frame?.id ?? 'Analog channel');
  }
  return [...all].map(([id, { bus, frames }]) => ({ id, text: `${bus} · ${list([...frames])}` }));
}

/** The path that the binding reads from the wire does not carry the value any more. */
export const viaGone = (p: Project, b: SignalBinding, row: ValueRow): boolean =>
  b.point !== 'variable' && b.via !== undefined && !wirePaths(p, row).some((x) => x.id === b.via);
