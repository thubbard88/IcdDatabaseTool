import { toInstances, toMessages, type InstanceDesign } from '../model/instances';
import type { Design, Project } from '../model/types';
import { designOf } from './migrate';
import type { StoredProject } from './storedProject';
import { DESIGN_KEYS, INSTANCE_KEYS } from './validate';

/** Between the project as format 4 keeps it and the present form, in which the workbench calculates. Both by ID. */

const without = (p: object, keys: readonly string[]) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k)));

/** The step from format 3: every message gets a definition of its own. The same on every computer. */
export function converted(p: Project): StoredProject {
  return { ...without(p, [...DESIGN_KEYS, 'committed']), ...toInstances(designOf(p)), committed: toInstances(p.committed) } as unknown as StoredProject;
}

const designIn = (p: StoredProject): InstanceDesign => Object.fromEntries(INSTANCE_KEYS.flatMap((k) => { const v = p[k as keyof StoredProject]; return v === undefined ? [] : [[k, v]]; })) as unknown as InstanceDesign;

export function opened(s: StoredProject): Project {
  return { ...without(s, [...INSTANCE_KEYS, 'committed']), ...toMessages(designIn(s)), committed: toMessages(s.committed) as Design } as unknown as Project;
}
