import type { Project, SoftwareMapping } from '../../../core/model/types';
import { beyondPath, same } from '../diff';
import { messagesAt, roleOf, signalById } from '../lookup';
import { once } from '../once';
import { mappingFor } from '../sources';
import { pathsByMessage, type SignalPath } from './paths';
import { signalVariables } from '../discreteVariables';

/**
 * The flight software variables of one LRU and signal as the requirements and the exports give them: one for the value, as
 * it always was, or one for each path where the paths have variables of their own (docs/design/signal-bindings.md,
 * section 12). What is in neither is told by `leftOutOf`, so that whoever leaves it out can say so.
 */

export interface PathVariable { path: SignalPath; mapping?: SoftwareMapping }
export interface VariablesAt {
  /** The one that serves the value. Also where every path has the same. */
  one?: SoftwareMapping;
  /** Set where the paths have variables of their own: every path, also one that has none. */
  each?: PathVariable[];
}

const at = (device: string, signalId: string) => JSON.stringify([device, signalId]);
/** Where some variable names its path. Asked for every signal of every LRU, so a project without one is done here. */
const withPaths = once((all: SoftwareMapping[]) => new Set(all.flatMap((m) => (m.frameId === undefined ? [] : [at(m.device, m.signalId)]))));

/** The paths by which these messages bring the signal, or take it, and the variable of each. A message without one of its own has that of the value. */
function pathsWith(p: Project, device: string, signalId: string, messageIds: string[]): PathVariable[] | undefined {
  if (!withPaths(signalVariables(p)).has(at(device, signalId))) return undefined;
  let own = false;
  const all = messageIds.flatMap((id) => {
    const here = pathsByMessage(p, device, signalId, id).filter((x) => x.messageId === id).map((path): PathVariable => ({ path, mapping: mappingFor(p, path) }));
    if (here.some((x) => x.mapping?.frameId !== undefined)) { own = true; return here; }
    const value = mappingFor(p, device, signalId, id);
    return here.map(({ path, mapping }) => ({ path, mapping: mapping ?? value }));
  });
  return own ? all : undefined;
}
const alike = (all: PathVariable[]) => all.every(({ mapping: m }) => m && same(beyondPath(m), beyondPath(all[0].mapping!)));

/** The variables of the signal as these messages bring it to an LRU, by its name, or take it from there. */
export function variablesAt(p: Project, device: string, signalId: string, messageIds: string[]): VariablesAt {
  const each = pathsWith(p, device, signalId, messageIds);
  if (each) return alike(each) ? { one: each[0].mapping } : { each };
  for (const id of messageIds) { const one = mappingFor(p, device, signalId, id); if (one) return { one }; }
  return {};
}

/** The project as it reads while nobody has marked a name as not assigned. */
const unmarked = once((p: Project): Project => (p.mappings.some((m) => m.unassigned) ? { ...p, mappings: p.mappings.map(({ unassigned: _mark, ...m }) => m) } : p));
/** The same for texts. A variable that is marked as not assigned to a path goes on in them, where nothing else serves the value: they say nothing of a path. */
export function variablesInText(p: Project, device: string, signalId: string, messageIds: string[]): VariablesAt {
  const found = variablesAt(p, device, signalId, messageIds);
  return found.one || found.each || unmarked(p) === p ? found : { one: variablesAt(unmarked(p), device, signalId, messageIds).one };
}

/** unassigned: nobody has said which path it is for. aside: the path it had is gone. none: a path without a name, beside one that has its own. */
export type LeftOut = { device: string; signalId: string } & ({ why: 'unassigned' | 'aside'; variable: string } | { why: 'none'; path: SignalPath });

/**
 * What an export of variables does not have, in the order of the project. A name without a path and without a mark that
 * serves its value, as in every project from before, is in the exports and not in here.
 */
export const leftOutOf = once((p: Project): LeftOut[] => {
  const about = new Map<string, SoftwareMapping[]>();
  for (const m of signalVariables(p)) { const key = at(m.device, m.signalId); const own = about.get(key); if (own) own.push(m); else about.set(key, [m]); }
  return [...about.values()].flatMap((all) => {
    if (!all.some((m) => m.frameId !== undefined || m.unassigned)) return [];
    const { device, signalId } = all[0];
    const found = messagesAt(p, device).filter((m) => m.signalIds.includes(signalId) && roleOf(p, m.id, device) !== '')
      .map((m) => ({ each: pathsWith(p, device, signalId, [m.id]) ?? [], one: mappingFor(p, device, signalId, m.id) }));
    const given = new Set(found.flatMap(({ each, one }) => [one, ...each.map((x) => x.mapping)]));
    return [
      ...all.filter((m) => !given.has(m) && m.variable).map((m): LeftOut => ({ device, signalId, variable: m.variable, why: m.frameId === undefined ? 'unassigned' : 'aside' })),
      ...found.flatMap(({ each }) => each.filter((x) => !x.mapping?.variable).map(({ path }): LeftOut => ({ device, signalId, why: 'none', path }))),
    ];
  });
});

/** "v, for [Calibrated Airspeed] (ICD-SIG-0611).", or the signal and the path that has no variable. */
export function leftOutText(p: Project, x: LeftOut): string {
  const signal = signalById(p, x.signalId);
  const name = signal ? `${signal.name} (${x.signalId})` : x.signalId;
  return x.why === 'none' ? `${name}, ${x.path.frameId} on ${x.path.bus}${x.path.portName === undefined ? '' : ` at port ${x.path.portName}`}.` : `${x.variable}, for ${name}.`;
}
