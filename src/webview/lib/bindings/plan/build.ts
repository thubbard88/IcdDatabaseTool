import { emptyProject } from '../../../../core/model/empty';
import type { Baseline, Configuration, Project } from '../../../../core/model/types';
import { baselineProject, exportProblem, GENERATOR, inFileName } from '../../baselines';
import { sha256 } from '../../sha256';
import { simulationFile, simulationText } from '../../simulation/build';
import { sourceOf } from '../../simulation/files';
import { allTargets, integrationChecksum, listsOf, type Integration } from '../data';
import { integrationThen } from '../successor';
import { resolve, type Diagnostic, type Observation, type Variable } from '../resolve';
import { compare } from '../resolve/diagnostics';
import { idOf } from '../resolve/values';
import { FORMAT, FORMAT_VERSION, FORMAT_VERSION_DISCRETES, type ConnectionPlan, type PlanObservation, type PlanTarget, type PlanVariable } from './file';

/** Writes what the resolver finds as the connection plan. Nothing is worked out a second time. */

export interface PlanExport {
  name: string;
  plan: ConnectionPlan;
  /** The bytes of the file. */
  text: string;
}

/** A baseline as its release files see it, so that the file for simulation is the one the release has. */
function designOf(baseline: Baseline): Project {
  const problem = exportProblem(baseline);
  if (problem) throw new Error(problem);
  const of: Baseline = { ...baseline, state: 'Released' };
  return baselineProject({ ...emptyProject(), baseline: of.label, baselines: [of] }, of)!;
}

function planVariable({ toIcd, fromIcd, basis, ...v }: Variable): PlanVariable {
  return { ...v, ...(toIcd ? { toIcd: { ...toIcd, basis } } : {}), ...(fromIcd ? { fromIcd: { ...fromIcd, basis } } : {}) };
}

function planObservation({ fromIcd, basis, reads, ...o }: Observation): PlanObservation {
  const read = reads && (({ toIcd, basis: from, ...r }) => ({ ...r, toIcd: { ...toIcd, basis: from } }))(reads);
  return { ...o, ...(fromIcd ? { fromIcd: { ...fromIcd, basis } } : {}), ...(read ? { reads: read } : {}) };
}

/** Of each endpoint that the configuration runs or records with. */
function symbolsOf(data: Integration, targets: PlanTarget[], used: (string | undefined)[], diagnostics: Diagnostic[]): Pick<ConnectionPlan, 'symbolLists'> {
  const lists = new Map(listsOf(data).symbolLists.map((x) => [x.id, x]));
  const own = targets.filter((t) => used.includes(t.id));
  if (!own.some((t) => lists.has(t.id))) return {};
  const symbolLists = own.map((t) => {
    const list = lists.get(t.id);
    if (!list) return { target: t.id, checked: false };
    const wrong = diagnostics.flatMap((d) => (d.target === t.id && d.name !== undefined ? [{ code: d.code, record: d.record, lru: d.lru!, name: d.name }] : []));
    return { target: t.id, checked: true, list: { file: list.file, read: list.read, names: list.symbols.length }, wrong };
  });
  return { symbolLists };
}

function planOf(design: Project, data: Integration, c: Configuration, baseline?: Baseline): ConnectionPlan {
  const r = resolve(design, data, c.id);
  const source = sourceOf(design, baseline);
  const names = new Map(design.devices.map((d) => [idOf(d), d.id]));
  // The targets that the plan refers to.
  const referred = new Set([...r.lrus.map((l) => l.target), ...(c.observers ?? []), ...r.diagnostics.map((d) => d.target)]);
  const targets = allTargets(data).filter((t) => referred.has(t.id))
    .map((t): PlanTarget => ({ id: t.id, key: t.key, name: t.name, kind: t.kind, names: t.names }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  // Those with both ends off, or with an end that is no LRU.
  const held = new Set(r.discretes.map((x) => x.discrete));
  const discretes = design.discreteLinks.flatMap((l) => l.discretes.map((x) => x.id)).filter((x) => !held.has(x)).sort(compare);
  return {
    format: FORMAT, formatVersion: r.discretes.some((d) => d.variables.length || d.observed.length) ? FORMAT_VERSION_DISCRETES : FORMAT_VERSION, generator: GENERATOR, source,
    simulationFile: { sha256: sha256(new TextEncoder().encode(simulationText(simulationFile(design, source)))) },
    integration: { sha256: integrationChecksum(data) },
    configuration: { id: c.id, name: c.name },
    ready: r.ready, observersReady: r.observersReady, symbols: 'not checked',
    ...symbolsOf(data, targets, [...r.lrus.map((l) => l.target), ...(c.observers ?? [])], r.diagnostics),
    lrus: r.lrus.map(({ id, ...l }) => ({ id, name: names.get(id)!, ...l })),
    targets,
    variables: r.variables.map(planVariable),
    frames: r.frames, deliveries: r.deliveries, external: r.external, observations: r.observations.map(planObservation),
    diagnostics: r.diagnostics,
    ...(r.discretes.length ? { discretes: r.discretes } : {}),
    ...(discretes.length ? { notInPlan: { discretes } } : {}),
  };
}

/**
 * The connection plan of one configuration: of the working copy, or of a baseline, always with the integration data of
 * today. Where a signal was replaced since the baseline, its names are read as those of the signal that the baseline has.
 * A plan that is not ready is made as well. The page and the command line tool both come here.
 */
export function connectionPlan(p: Project, configurationId: string, baseline?: Baseline): PlanExport {
  if (p.integrationNewer !== undefined) throw new Error('The software endpoints, signal bindings and configurations of this project were made by a newer version of ICD Workbench, and are not read here. Update to make a connection plan.');
  const configuration = listsOf(p).configurations.find((c) => c.id === configurationId);
  if (!configuration) throw new Error(`There is no configuration ${configurationId}.`);
  const design = baseline ? designOf(baseline) : p;
  const plan = planOf(design, baseline ? integrationThen(p, design) : p, configuration, baseline);
  return { name: `icd-connections-${inFileName(configuration.name)}.json`, plan, text: `${JSON.stringify(plan, null, 1)}\n` };
}
