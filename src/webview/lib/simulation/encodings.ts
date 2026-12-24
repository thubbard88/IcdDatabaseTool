import type { Bus, Project } from '../../model/types';
import type { Encoding } from './file';
import type { GapCode } from './gaps';

/** The encoding of each frame of a bus by its ID, or why there is none. It comes from the description that the wire codecs are made from. */
export function encodingsOf(_p: Project, _bus: Bus): Map<string, Encoding | { code: GapCode; reasons: string[] }> {
  return new Map();
}
