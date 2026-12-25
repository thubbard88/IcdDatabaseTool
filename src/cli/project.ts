import { ProjectFileError } from '../storage/checked';
import { markText, named, namedDesign, namesOf, stored } from '../storage/names';
import { opened } from '../storage/records';
import { loadReadOnly } from '../storage/readOnly';
import { ReadOnlyError } from '../storage/repository';
import { openedPaths } from '../webview/lib/bindings/fixPaths';
import { baselineDesign, exportProblem } from '../webview/lib/baselines';
import { emptyProject } from '../webview/model/empty';
import type { Baseline, Design, Project } from '../webview/model/types';
import { EXIT, Refusal } from './result';

/**
 * Opening a project and choosing a version of it. The only place that reads a data folder, and it cannot write to one. A name
 * without a path is held against the last commit as in the workbench, in memory only.
 */

export interface Opened { folder: string; project: Project; revision: string; notes: string[] }

export async function open(folder: string): Promise<Opened> {
  let found: Awaited<ReturnType<typeof loadReadOnly>>;
  try {
    found = await loadReadOnly(folder);
  } catch (e) {
    // Storage says with a plain Error what it cannot read. Any other kind is a fault in the program.
    if (e instanceof ProjectFileError || e instanceof ReadOnlyError || (e instanceof Error && e.constructor === Error)) throw new Refusal(EXIT.invalid, `${folder}: ${e.message}`);
    throw e;
  }
  if (!found) throw new Refusal(EXIT.invalid, `${folder} holds no ICD project. Name the folder that has project.json in it.`);
  return { folder, project: openedPaths(named(opened(found.project))), revision: found.revision, notes: found.warning ? [found.warning] : [] };
}

/** One version of a project: what is being worked on, or a baseline. */
export interface Version {
  p: Project;
  source: { kind: 'working copy'; revision: string } | { kind: 'baseline'; label: string; id?: string; revision?: string; checksum?: string };
  /** Puts permanent IDs in the place of names of devices and buses in a key, as the project does in the decisions it stores. */
  mark: (text: string) => string;
}

const version = (p: Project, source: Version['source']): Version => { const names = namesOf(p, stored(p)); return { p, source, mark: (text) => markText(names, text) }; };
export const workingCopy = (o: Opened): Version => version(o.project, { kind: 'working copy', revision: o.revision });

export function findBaseline(o: Opened, label: string): Baseline {
  const b = o.project.baselines.find((x) => x.label === label);
  if (!b) throw new Refusal(EXIT.usage, `${o.folder} has no baseline "${label}". ${o.project.baselines.length ? `It has ${o.project.baselines.map((x) => `"${x.label}"`).join(', ')}.` : 'It has none yet.'}`);
  return b;
}

/** The design of a baseline in stored form. Refused when it is not what was released, or not known any more. */
export function designOfBaseline(o: Opened, label: string): Design {
  const b = findBaseline(o, label);
  const altered = b.snapshot && exportProblem(b);
  if (altered) throw new Refusal(EXIT.invalid, altered);
  const design = baselineDesign(o.project, label);
  if (!design) throw new Refusal(EXIT.invalid, `Baseline ${label} was recorded before baselines kept their content, so nothing is known about what was in it.`);
  return design;
}

/** A baseline as a project of its own, so that nothing of the working copy gets into a result. */
export function baselineVersion(o: Opened, label: string): Version {
  const b = findBaseline(o, label);
  const design = designOfBaseline(o, label);
  // Its own rule on requirement IDs or none, never that of a new project.
  const { requirementIds: _ids, ...none } = emptyProject();
  const p = {
    ...none, ...namedDesign(design), committed: design, baseline: label, baselineLabel: `Baseline ${label}`,
    oldNames: o.project.oldNames, removedIds: o.project.removedIds, dispositions: b.validation?.decisions ?? [],
  } as Project;
  return version(p, { kind: 'baseline', label, id: b.id, revision: b.revision, checksum: b.checksum });
}

export const versionOf = (o: Opened, label?: string): Version => (label === undefined ? workingCopy(o) : baselineVersion(o, label));

export const sourceText = (s: Version['source']) => (s.kind === 'baseline' ? `baseline ${s.label}${s.revision ? `, ${s.revision}` : ''}` : `working copy ${s.revision}`);

/** A device or bus by its permanent ID, with the name it goes by. */
export const deviceRef = (p: Project, name: string) => ({ id: p.devices.find((d) => d.id === name)?.uid ?? name, name });
export const busRef = (p: Project, name: string) => ({ id: p.buses.find((b) => b.name === name)?.id ?? name, name });
