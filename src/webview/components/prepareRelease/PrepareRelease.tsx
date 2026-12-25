import { useLayoutEffect, useMemo, useState } from 'react';
import { labelOf } from '../../lib/commits';
import { applyRelease, problemsByStep, releasedBy, releaseIn, releaseStates, reviewRelease, stillReviewed, takeCandidate, type Around, type ReleaseDraft, type StepId } from '../../lib/prepareRelease';
import { releaseGuide } from '../../lib/prepareReleaseSession';
import { releaseFiles } from '../../lib/releaseFiles';
import type { Target } from '../../lib/router';
import { useProject } from '../../model/store';
import { Frame, Guided } from '../guided/Guided';
import { useYourName } from '../YourName';
import { ApprovalsStep } from './ApprovalsStep';
import { AssessmentStep } from './AssessmentStep';
import { CandidateStep } from './CandidateStep';
import { ConfirmStep } from './ConfirmStep';
import { Done } from './Done';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose what to release', 'The committed design that is reviewed from here on, what is still open around it, and what changed since an earlier baseline.'],
  2: ['Look at the assessment', 'What has been verified in this revision, what is open, and what was accepted with a reason.'],
  3: ['Check the approvals', 'Who has approved exactly this revision, and what a missing approval does.'],
  4: ['Review and release', 'What is frozen under which label, which files are made from it, and where they go.'],
};

/** Guided release, at baselines/prepare:release. */
export function PrepareRelease({ target }: { target?: Target }) {
  const s = releaseGuide.use();
  const { project } = useProject();
  return <Guided guide={releaseGuide} first={{ origin: { screen: 'baselines' } }} target={target} done={s && releaseIn(project, s.draft) && <Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { project, saved, dirty, conflicts, opening, source } = useProject();
  const s = releaseGuide.use()!;
  const { base, draft, step, confirmed, seen } = s;
  const place = useMemo(() => ({ opening, folder: source.folder }), [opening, source.folder]);
  const around = useMemo<Around>(() => ({ saved, conflicts: conflicts.length, user: source.user }), [saved, conflicts.length, source.user]);
  const you = useYourName([draft.by, (by) => releaseGuide.edit((d) => ({ ...d, by }))]);

  // An approval given or a save made on the way is no other design, so the review goes on with it. What a finished step
  // rested on is still compared.
  const stale = releaseGuide.isStale(s, project, place);
  useLayoutEffect(() => { if (stale && stillReviewed(base, project)) releaseGuide.recheck(project, place); }, [stale, base, project, place]);

  const problems = useMemo(() => problemsByStep(base, draft, around), [base, draft, around]);
  const states = useMemo(() => releaseStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const [opened] = useState(() => new Date().toISOString());
  const { candidate, label, by, against, mode, codecs, simulink, simulation } = draft;
  const review = useMemo(() => (step === 4 ? reviewRelease(base, { ...draft, candidate, label, by, against }, around, opened) : undefined), [step, base, candidate, label, by, against, around]);
  const files = useMemo(() => review?.baseline && releaseFiles(review.baseline, mode, { codecs, simulink, simulation }), [review, mode, codecs, simulink, simulation]);
  const edit = (change: (d: ReleaseDraft) => ReleaseDraft) => releaseGuide.edit(change);
  const inFolder = !source.preview;
  const wanted = !!files?.some((f) => !draft.off.includes(f.key));

  const latest = base.history[0];
  return (
    <Frame
      guide={releaseGuide} states={states} problems={problems} head={HEAD} review={review} made={() => ({ id: label, edits: [] })}
      applyLabel={`Release ${label.trim()} and save`}
      promise="Nothing is released, saved or written until you confirm the last step."
      apply={(live) => {
        if (source.unchecked) return { ok: false, why: 'blocked', text: 'The folder is still being checked. Release once that is done.' };
        if (inFolder && wanted && !s.filesTo) return { ok: false, why: 'blocked', text: 'Choose a folder for the files first, or select no files.' };
        const got = applyRelease(live === seen, base, draft, around, new Date().toISOString());
        // What an earlier try left behind is not about this one.
        if (got.ok) { releaseGuide.patch({ results: undefined, saveAsked: undefined, writing: undefined }); you.remember(); }
        return got;
      }}
    >
      {(shown) => {
        switch (step) {
          case 1: return (
            <CandidateStep
              {...{ base, draft, edit, you }} problems={shown} saved={saved} dirty={dirty} conflicts={conflicts} trouble={source.trouble?.message} revision={latest ? labelOf(base.history, latest) : 'Nothing committed yet'}
              onTake={() => { edit((d) => takeCandidate(base, d)); releaseGuide.patch({ confirmed: {}, notes: [] }); }}
            />
          );
          case 2: return <AssessmentStep base={base} />;
          case 3: return <ApprovalsStep base={base} saved={saved} />;
          case 4: return review && <ConfirmStep {...{ base, draft, edit, review, files }} by={releasedBy(draft, around)} saved={saved} folder={s.filesTo} preview={!inFolder} onFolder={(folder) => releaseGuide.patch({ filesTo: folder })} />;
        }
      }}
    </Frame>
  );
}
