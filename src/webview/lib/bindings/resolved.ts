import type { Project } from '../../model/types';
import { once } from '../once';
import { lastName } from './follow';
import { resolve, type Diagnostic, type Resolved } from './resolve';

/**
 * What the resolver finds in the project on screen, once for each version of it and each configuration: typing in a box
 * changes neither, and coming back to the page asks again for what was asked before.
 */
const known = once((_: Project) => new Map<string, Resolved>());

export function resolvedFor(p: Project, configurationId: string): Resolved {
  const all = known(p);
  let own = all.get(configurationId);
  if (!own) {
    const found = resolve(p, p, configurationId);
    all.set(configurationId, (own = { ...found, diagnostics: found.diagnostics.map((d) => byName(p, d)) }));
  }
  return own;
}

/** The resolver has only the ID of an LRU that is gone. The page says what it was called. */
function byName(p: Project, d: Diagnostic): Diagnostic {
  if (!d.lru || p.devices.some((x) => (x.uid ?? x.id) === d.lru)) return d;
  const name = lastName(p, d.lru);
  return name ? { ...d, message: d.message.replaceAll(d.lru, name) } : d;
}
