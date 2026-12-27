import type { Project, SoftwareMapping } from '../../core/model/types';
import { once } from './once';

/**
 * `mappings` holds the flight software variables of signals and those of discretes (#338). Whoever works with signals,
 * their sources and their paths takes `signalVariables`, and never sees a record without a signal.
 */

/** The flight software variable of a discrete, at the LRU that sets it or at the one that reads it. It has nothing else. */
export type DiscreteVariable = Pick<SoftwareMapping, 'device' | 'variable' | 'simulation'> & { discreteId: string };

export const ofDiscrete = <T extends Pick<SoftwareMapping, 'discreteId'>>(m: T): m is T & { discreteId: string } => m.discreteId !== undefined;

const split = once((all: SoftwareMapping[]) => {
  const discretes = all.filter(ofDiscrete);
  return { signals: discretes.length ? all.filter((m) => !ofDiscrete(m)) : all, discretes };
});
/** The variables of signals: the very same list where there are no others. */
export const signalVariables = (of: { mappings: SoftwareMapping[] }): SoftwareMapping[] => split(of.mappings).signals;
/** The variables of discretes, in the order of the project. */
export const discreteVariables = (of: { mappings: SoftwareMapping[] }): DiscreteVariable[] => split(of.mappings).discretes;
/** One as it is stored. An empty one is none. */
export const discreteVariable = ({ device, discreteId, variable, simulation }: DiscreteVariable): SoftwareMapping | undefined =>
  (variable || simulation ? { device, discreteId, variable, ...(simulation ? { simulation } : {}) } as SoftwareMapping : undefined);

const byDiscrete = once((all: SoftwareMapping[]) => {
  const out = new Map<string, SoftwareMapping[]>();
  for (const m of split(all).discretes) { const key = `${m.device}|${m.discreteId}`; const own = out.get(key); if (own) own.push(m); else out.set(key, [m]); }
  return out;
});
/** Those of one discrete at one LRU, by name: one, or several after a Git merge. */
export const variablesOfDiscrete = (p: { mappings: SoftwareMapping[] }, device: string, discreteId: string): SoftwareMapping[] => byDiscrete(p.mappings).get(`${device}|${discreteId}`) ?? [];

/** The project with what the flight software, the simulation or both call a discrete at an LRU. Without either name the record goes. */
export function withDiscreteName(p: Project, device: string, discreteId: string, change: Partial<Pick<DiscreteVariable, 'variable' | 'simulation'>>): Project {
  const [cur] = variablesOfDiscrete(p, device, discreteId);
  const given = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v?.trim() ? v : '']));
  if (Object.entries(given).every(([k, v]) => (cur?.[k as 'variable'] ?? '') === v)) return p;
  const next = discreteVariable({ ...cur, device, discreteId, variable: cur?.variable ?? '', ...given });
  return { ...p, mappings: cur ? p.mappings.flatMap((m) => (m !== cur ? m : next ?? [])) : next ? [...p.mappings, next] : p.mappings };
}
