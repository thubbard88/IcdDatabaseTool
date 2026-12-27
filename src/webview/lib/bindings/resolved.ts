import type { Project } from '../../../core/model/types';
import { once } from '../once';
import { resolve, type Resolved } from './resolve';

/**
 * What the resolver finds in the project on screen, once for each version of it and each configuration: typing in a box
 * changes neither, and coming back to the page asks again for what was asked before.
 */
const known = once((_: Project) => new Map<string, Resolved>());

export const isResolved = (p: Project, configurationId: string): boolean => known(p).has(configurationId);

export function resolvedFor(p: Project, configurationId: string): Resolved {
  const all = known(p);
  let own = all.get(configurationId);
  if (!own) all.set(configurationId, (own = resolve(p, p, configurationId)));
  return own;
}
