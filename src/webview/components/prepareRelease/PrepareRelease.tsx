import { useLayoutEffect, useMemo, useState } from 'react';
import { labelOf } from '../../../core/commits';
import { applyRelease, problemsByStep, releasedBy, releaseIn, releaseStates, filesOf, reviewRelease, stillReviewed, takeCandidate, type Around, type ReleaseDraft, type StepId } from '../../lib/prepareRelease';
import { releaseGuide } from '../../lib/prepareReleaseSession';
import type { Target } from '../../../core/places';
import { useProject } from '../../model/store';
import { Frame, Guided } from '../guided/Guided';
import { useYourName } from '../YourName';
import { useActOff } from '../governed/Act';
import { UnsavedAccepted } from '../governed/UnsavedAccepted';
import { releaseAct, releaseBlocker } from '../../../core/governed';
import { releaseNow } from '../../../core/releaseNow';
import { ApprovalsStep } from './ApprovalsStep';
import { AssessmentStep } from './AssessmentStep';
import { CandidateStep } from './CandidateStep';
import { ConfirmStep, FOLDER, folderFirst } from './ConfirmStep';
import { controlId } from '../guided/fields';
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
  const { saved, source } = useProject();
  return <Guided free={!!source.governed} guide={releaseGuide} first={{ origin: { screen: 'baselines' } }} target={target} done={s && releaseIn(saved, s.draft) && <Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { project, saved, dirty, conflicts, opening, source, govern } = useProject();
  const { governed } = source;
  const off = useActOff();
  const s = releaseGuide.use()!;
  const { base, draft, step, confirmed, seen } = s;
  const place = useMemo(() => ({ opening, folder: source.folder }), [opening, source.folder]);
  const around = useMemo<Around>(() => ({ saved, conflicts: conflicts.length, user: governed?.account ?? source.user, governed }), [saved, conflicts.length, source.user, governed]);
  const you = useYourName([draft.by, (by) => releaseGuide.edit((d) => ({ ...d, by }))]);

  // An approval given or a save made on the way is no other design, so the review goes on with it. What a finished step
  // rested on is still compared.
  const stale = releaseGuide.isStale(s, project, place);
  useLayoutEffect(() => { if (stale && stillReviewed(base, project)) releaseGuide.recheck(project, place); }, [stale, base, project, place]);

  // In a governed project the server knows only the accepted warnings that are saved, and the release holds those.
  const recorded = useMemo(() => (governed && base.dispositions !== saved.dispositions ? { ...base, dispositions: saved.dispositions } : base), [base, saved.dispositions, !!governed]);
  const problems = useMemo(() => problemsByStep(recorded, draft, around), [recorded, draft, around]);
  const { blockers } = useMemo(() => releaseNow(recorded, saved, governed), [recorded, saved, governed]);
  const states = useMemo(() => releaseStates(base, draft, confirmed, problems, blockers), [base, draft, confirmed, problems, blockers]);
  const [opened] = useState(() => new Date().toISOString());
  const { candidate, label, by, against, mode, codecs, simulink, simulation } = draft;
  const review = useMemo(() => (step === 4 ? reviewRelease(recorded, { ...draft, candidate, label, by, against }, around, opened) : undefined), [step, recorded, candidate, label, by, against, around]);
  const made = useMemo(() => review?.baseline && filesOf(review.baseline, { ...draft, mode, codecs, simulink, simulation }), [review, mode, codecs, simulink, simulation, draft.off]);
  const files = made?.files;
  const edit = (change: (d: ReleaseDraft) => ReleaseDraft) => releaseGuide.edit(change);
  const inFolder = !source.preview;
  const wanted = !!files?.some((f) => !made!.off.includes(f.key));

  const latest = base.history[0];
  return (
    <Frame
      guide={releaseGuide} states={states} problems={problems} head={HEAD} review={review} made={() => ({ id: label, edits: [] })}
      act={governed ? undefined : 'release'} applyLabel={governed ? `Release baseline ${label.trim()}` : `Release baseline ${label.trim()} and save`}
      server={governed && {
        why: off ?? releaseBlocker(governed),
        send: (done) => {
          // Without the accepted warnings that are not saved: the server refuses a release that names one.
          const got = releaseAct({ ...project, dispositions: saved.dispositions }, draft.candidate, draft.label, governed, new Date().toISOString());
          if ('error' in got) return got.error;
          releaseGuide.patch({ results: undefined, writing: undefined, audit: undefined });
          govern(got.act, done);
          return undefined;
        },
      }}
      promise="Nothing is released, saved or written until you confirm the last step."
      apply={(live) => {
        if (source.unchecked) return { ok: false, why: 'blocked', text: 'The folder is still being checked. Release once that is done.' };
        if (inFolder && wanted && !s.filesTo) {
          document.getElementById(controlId(FOLDER))?.focus();
          return { ok: false, why: 'blocked', text: folderFirst(files!.some((f) => made!.required.includes(f.kind))) };
        }
        const got = applyRelease(live === seen, base, draft, around, new Date().toISOString());
        // What an earlier try left behind is not about this one.
        if (got.ok && !governed) { releaseGuide.patch({ results: undefined, writing: undefined, audit: undefined }); you.remember(); }
        return got;
      }}
    >
      {(shown, go) => {
        switch (step) {
          case 1: return (
            <CandidateStep
              {...{ draft, edit, you }} base={base} recorded={recorded} problems={shown} saved={saved} dirty={dirty} conflicts={conflicts} trouble={source.trouble?.message} revision={latest ? labelOf(base.history, latest) : 'Nothing committed yet'}
              onTake={() => { edit((d) => takeCandidate(base, d)); releaseGuide.patch({ confirmed: {}, notes: [] }); }}
            />
          );
          case 2: return <AssessmentStep base={recorded} saved={saved} governed={governed} against={draft.against} unsaved={governed && <UnsavedAccepted project={base} saved={saved} />} />;
          case 3: return <ApprovalsStep base={recorded} saved={saved} go={go} />;
          case 4: return review && <ConfirmStep {...{ base, recorded, draft, edit, review, files }} by={releasedBy(draft, around)} saved={saved} folder={s.filesTo} preview={!inFolder} governed={governed} onFolder={(folder) => releaseGuide.patch({ filesTo: folder })} />;
        }
      }}
    </Frame>
  );
}
