import type { Baseline, Project } from '../model/types';
import { createGuide, type Origin, type Place } from './guided/session';
import { confirmRelease, newRelease, problemsByStep, rebaseRelease, releaseIn, releaseStates, STEPS, type ReleaseDraft, type StepId } from './prepareRelease';
import { packageFolder, releaseFiles, writeRelease, type Results } from './releaseFiles';
import { saveBytes, type ExportFolder } from './saveFile';

/** The release being prepared. */

/** Address of the workflow, below Baselines. */
export const PREPARE_RELEASE = 'prepare:release';

interface Extras {
  /** Where the files go. Known only as long as the workbench is open. */
  filesTo: ExportFolder;
  /** The save that belongs to the release was asked for. */
  saveAsked: boolean;
  /** How it went with each file of the release. */
  results: Results;
  writing: boolean;
}

export const releaseGuide = createGuide<ReleaseDraft, StepId, undefined, Extras>({
  key: 'prepare-release', at: { screen: 'baselines', param: PREPARE_RELEASE }, noun: 'release', doing: 'Preparing a release', steps: STEPS,
  start: newRelease, idOf: (d) => d.candidate.revision, nameOf: (_base, d) => d.label.trim() || undefined,
  isIn: (live, d) => !!releaseIn(live, d),
  confirm: confirmRelease, rebase: rebaseRelease, enter: (_base, d, step) => (step > 1 && !d.begun ? { ...d, begun: true } : d),
  probe: (base, d, so) => { releaseStates(base, d, so, problemsByStep(base, d, { saved: base, conflicts: 0 })); },
});

/** From a button that starts the workflow. */
export const beginRelease = (p: Project, at: Place, origin: Origin): void => releaseGuide.start(p, at, { origin });

/** Writes what is not there yet of a stored release. The results stay with the draft, whatever screen is open meanwhile. */
export async function writeFiles(b: Baseline): Promise<void> {
  const s = releaseGuide.current();
  if (!s || s.writing) return;
  const { applied, filesTo, draft } = s;
  // The draft can be closed and another one begun before the last file is written.
  const mine = () => releaseGuide.current()?.applied === applied;
  releaseGuide.patch({ writing: true });
  try {
    await writeRelease(b, releaseFiles(b, draft.mode, draft), draft.off, s.results ?? {}, (path, content, type) => saveBytes(`${packageFolder(b)}/${path}`, content, type, filesTo), (results) => { if (mine()) releaseGuide.patch({ results }); }, draft);
  } finally {
    if (mine()) releaseGuide.patch({ writing: false });
  }
}
