import type { Project } from '../src/core/model/types';

/** What the check of tsconfig.door.json has to refuse. If it ever lets one through, that line is an error itself. */

// @ts-expect-error A list worked out here.
export const filtered = (p: Project): Project => ({ ...p, realizations: p.realizations.filter((r) => !r.example) });
// @ts-expect-error A list worked out here.
export const mapped = (p: Project): Project => ({ ...p, messages: p.messages.map((m) => ({ ...m, name: '' })) });
// @ts-expect-error A copy of the roles.
export const spread = (p: Project): Project => ({ ...p, roles: { ...p.roles, X: {} } });
// @ts-expect-error A list worked out here.
export const unlinked = (p: Project): Project => ({ ...p, discreteLinks: p.discreteLinks.filter((l) => l.discretes.length) });
// @ts-expect-error A list put together here.
export const connected = (p: Project): Project => ({ ...p, connectors: [...p.connectors, p.connectors[0]] });
export function inPlace(p: Project): void {
  // @ts-expect-error A role set in place.
  p.roles.X.Y = 'P';
  // @ts-expect-error A value set in place.
  p.realizations[0].frames[0].rateHz = 1;
  // @ts-expect-error A value of a link set in place.
  p.discreteLinks[0].bus = 'X';
  // @ts-expect-error A pin set in place.
  p.connectors[0].pins['1'] = ['', '', '', '', ''];
}
/** This is no edit of them, and passes. */
export const others = (p: Project): Project => ({ ...p, signals: [], messages: p.messages });
