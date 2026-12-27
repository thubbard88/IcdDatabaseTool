import { keptDesign } from '../../../storage/records';
import type { Baseline, Project } from '../../../core/model/types';
import { inFileName } from '../baselines';
import { checksum } from '../sha256';
import { simulationFile, simulationText } from './build';
import type { Source } from './file';

/** The files for simulation of a project: one for the whole system, and one for each LRU. */

export interface SimulationExport {
  key: string;
  name: string;
  title: string;
  /** Name of the LRU. Absent for the whole system. */
  lru?: string;
  make: () => string;
}

export const sourceOf = (p: Project, b: Baseline | undefined): Source => (b ? { kind: 'baseline', label: b.label, id: b.id ?? b.label, revision: b.revision ?? '', checksum: b.checksum ?? '' }
  : { kind: 'working copy', ...(p.baseline ? { baseline: p.baseline } : {}), checksum: checksum(keptDesign(p)) });

/** From the working copy, or from a baseline of it given as `baselineProject` makes it. */
export function simulationFiles(p: Project, baseline?: Baseline): SimulationExport[] {
  let source: Source | undefined;
  const make = (lru?: string) => () => simulationText(simulationFile(p, (source ??= sourceOf(p, baseline)), lru));
  const names = p.devices.map((d) => inFileName(d.id));
  // Some file systems take names that differ only in case for the same.
  const twice = (name: string) => names.filter((x) => x.toLowerCase() === name.toLowerCase()).length > 1;
  return [
    { key: 'simulation:system', name: 'icd-simulation.json', title: 'Simulation, whole system', make: make() },
    ...p.devices.map((d, i) => ({ key: `simulation-lru:${d.id}`, name: `icd-simulation-lru-${names[i]}${twice(names[i]) ? `-${inFileName(d.uid ?? String(i + 1))}` : ''}.json`, title: `Simulation, LRU ${d.id}`, lru: d.id, make: make(d.id) })),
  ];
}
