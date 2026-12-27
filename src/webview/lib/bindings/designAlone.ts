import { recordsBehind } from '../../../storage/records';
import type { Project } from '../../../core/model/types';
import { INTEGRATION_KEYS } from './data';

/** So many are kept: that on screen, the stored one and those of the last Undo steps. */
const KEEP = 4;
const recent: { fields: Map<PropertyKey, unknown>; view: Project }[] = [];
const views = new WeakMap<Project, Project>();

/**
 * The design of a project as the resolver reads it: with its records, and without targets, signal bindings and
 * configurations. Two versions of the project that differ in those alone have the very same design, so that what was
 * worked out from it (once.ts), such as every path, stays when a name is entered for an endpoint beside the ICD. The lists
 * are left out and not only passed over: what is worked out from a design cannot depend on them without it being seen.
 */
export function designAlone(p: Project): Project {
  const known = views.get(p);
  if (known) return known;
  const fields = new Map<PropertyKey, unknown>(Object.entries(p).filter(([k, v]) => v !== undefined && !(INTEGRATION_KEYS as readonly string[]).includes(k)));
  let own = recent.find((x) => x.fields.size === fields.size && [...fields].every(([k, v]) => x.fields.get(k) === v));
  if (!own) {
    const { targets: _t, signalBindings: _b, configurations: _c, symbolLists: _s, ...design } = p;
    own = { fields, view: design.records ? design : { ...design, records: recordsBehind(p) } };
  }
  const at = recent.indexOf(own);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(own);
  recent.length = Math.min(recent.length, KEEP);
  views.set(p, own.view);
  views.set(own.view, own.view);
  return own.view;
}
