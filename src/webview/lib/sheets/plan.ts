import type { Project } from '../../model/types';
import { storeProblems } from '../../../storage/storable';
import { same } from '../diff';
import type { PreviewConflict, PreviewNote, PreviewRow } from '../guided/importPreview';
import { withBusTypes } from '../protocols';
import { untouchable } from './beyond';
import type { FileRow } from './mapping';
import { Planner, type Choices } from './planner';
import { buses, lrus, members, messages, ports, requirements, routing, signals, software, subsystems, types } from './planLogic';
import { analog, connectors, discretes, frames, transmissions } from './planPhysical';

export type { Choices } from './planner';

export interface Plan {
  /** The project as it would be. Still the one it was made from when nothing changes. */
  project: Project;
  rows: PreviewRow[];
  conflicts: PreviewConflict[];
  notes: PreviewNote[];
  /** What the project has and the file does not. */
  kept: string[];
  /** Why the outcome could not be stored. There should be none: every value was checked before. */
  faults: string[];
}

/** Works out what the rows of a file would make of the project. Changes nothing. */
export const planImport = (p: Project, rows: FileRow[], choices: Choices): Plan => withBusTypes(p.busTypes, () => {
  const pl = new Planner(p, rows, choices);
  // In the order in which one needs the other.
  for (const step of [subsystems, signals, types, buses, lrus, ports, messages, members, requirements, routing, software, transmissions, frames, analog, connectors, discretes]) step(pl);
  const project = settled(p, pl.q);
  return { project, rows: pl.rows, conflicts: pl.conflicts, notes: pl.notes, kept: pl.kept, faults: project === p ? [] : [...storeProblems(project), ...(same(untouchable(p, p), untouchable(project, p)) ? [] : ['The import would change a shared or released definition, or an interface. Change those in the workbench.'])] };
});

/** The project itself when nothing in it changed, so that no Undo step is made of an import that does nothing. Records are worked out for a project that has none yet, which is no change. */
function settled(before: Project, after: Project): Project {
  let changed = false;
  const out = { ...before } as Record<string, unknown>;
  for (const [k, v] of Object.entries(after)) if (!same(out[k], v) && !(out[k] === undefined && Array.isArray(v) && !v.length)) { out[k] = v; changed ||= k !== 'records' || !!before.records; }
  return changed ? (out as unknown as Project) : before;
}
