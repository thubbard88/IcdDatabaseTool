import type { AuditSaid } from '../../core/model/governed';
import { candidateOf } from '../../core/baselines';
import type { Baseline, Project } from '../../core/model/types';
import { createGuide, isElsewhere, type Origin, type Place } from './guided/session';
import { pendingCount } from '../../core/shared';
import { confirmRelease, filesOf, movedText, newRelease, problemsByStep, rebaseRelease, releaseIn, releaseStates, STEPS, takeCandidate, type ReleaseDraft, type StepId } from './prepareRelease';
import { packageFolder, writeRelease, type Results } from '../../core/releaseFiles';
import { saveBytes, type ExportFolder } from './saveFile';

/** The release being prepared. */

/** Address of the workflow, below Baselines. */
export const PREPARE_RELEASE = 'prepare:release';

interface Extras {
  /** The label that somebody else released while the workflow was open. It says so there, and the draft goes when that is left. */
  taken: string;
  /** Where the files go. Known only as long as the workbench is open. */
  filesTo: ExportFolder;
  /** How it went with each file of the release. */
  results: Results;
  writing: boolean;
  /** What the manifest of a governed project was given of the audit history. */
  audit: AuditSaid;
}

export const releaseGuide = createGuide<ReleaseDraft, StepId, undefined, Extras>({
  key: 'prepare-release', at: { screen: 'baselines', param: PREPARE_RELEASE }, noun: 'release', doing: 'Preparing a release', steps: STEPS,
  start: newRelease, idOf: (d) => d.candidate.revision, nameOf: (_base, d) => d.label.trim() || undefined,
  isIn: (live, d) => !!releaseIn(live, d),
  confirm: confirmRelease, rebase: rebaseRelease, enter: (_base, d, step) => (step > 1 && !d.begun ? { ...d, begun: true } : d),
  // First what is not committed is settled, as that makes another commit.
  onward: (live, d) => { const says = pendingCount(live) ? undefined : movedText(live, d); return says === undefined ? undefined : { says, label: reviewLabel(live, d) }; },
  resume: reviewCommitted,
  over: (live, s) => {
    const label = s.draft.label.trim();
    const has = (p: Project) => p.baselines.some((b) => b.label === label);
    if (!has(live)) return false;
    // One that is typed and in use already is a mistake to mend. A proposed label, and one that got through the first step, was free.
    return s.base ? !has(s.base) || (s as Partial<Extras>).taken === label : label === s.initial.label.trim() || !!s.draft.begun;
  },
  probe: (base, d, so) => { releaseStates(base, d, so, problemsByStep(base, d, { saved: base, conflicts: 0 })); },
});

/** On the button that goes on with the design as it is committed now. */
export function reviewLabel(p: Project, d: ReleaseDraft): string {
  const { revision } = candidateOf(p);
  return revision === d.candidate.revision ? `Review ${revision} as it is now` : `Review ${revision}`;
}

/**
 * Goes on with the design that is committed now, at the step that is open. All that was entered stays. Asking for this is the
 * choice of the candidate, so a finished first step stays finished; what was looked at in the others is looked at again.
 */
export function reviewCommitted(live: Project, at: Place): void {
  releaseGuide.recheck(live, at);
  const s = releaseGuide.current();
  if (!s || isElsewhere(s, at)) return;
  const draft = takeCandidate(s.base, s.draft);
  releaseGuide.patch({ draft, confirmed: s.confirmed[1] ? confirmRelease(s.base, draft, 1, s.confirmed) : s.confirmed });
}

/** The project moved on while the workflow is open. Notes stay until they are dismissed. */
export function followProject(live: Project, at: Place): void {
  const s = releaseGuide.current();
  if (!s) return;
  const gone = releaseGuide.rules.over?.(live, s);
  releaseGuide.recheck(live, at);
  const { notes = [] } = releaseGuide.current() ?? {};
  releaseGuide.patch({ notes: [...new Set([...s.notes, ...notes])], ...(gone ? { taken: s.draft.label.trim() } : {}) });
}

/** From a button that starts the workflow. */
export const beginRelease = (p: Project, at: Place, origin: Origin): void => releaseGuide.start(p, at, { origin });

/** Writes what is not there yet of a stored release. `ask`: for the audit history, in a governed project. The results stay with the draft, whatever screen is open meanwhile. */
export async function writeFiles(b: Baseline, ask?: () => Promise<AuditSaid>): Promise<void> {
  const s = releaseGuide.current();
  if (!s || s.writing) return;
  const { applied, filesTo, draft } = s;
  // The draft can be closed and another one begun before the last file is written.
  const mine = () => releaseGuide.current()?.applied === applied;
  const audit = ask && (async () => {
    const said = await ask().catch((e: Error): AuditSaid => ({ missing: 'The database could not be asked.', detail: e.message }));
    if (mine()) releaseGuide.patch({ audit: said });
    return said;
  });
  releaseGuide.patch({ writing: true });
  try {
    const { files, off, options } = filesOf(b, draft);
    await writeRelease(b, files, off, s.results ?? {}, (path, content, type) => saveBytes(`${packageFolder(b)}/${path}`, content, type, filesTo), (results) => { if (mine()) releaseGuide.patch({ results }); }, options, audit);
  } finally {
    if (mine()) releaseGuide.patch({ writing: false });
  }
}
