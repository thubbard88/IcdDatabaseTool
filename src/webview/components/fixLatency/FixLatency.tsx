import { useEffect, useMemo } from 'react';
import { signalNow } from '../../lib/changeRate';
import { applyFix, diagnose, fixStates, isChosen, problemsByStep, reviewFix, standing, type FixDraft, type StepId } from '../../lib/fixLatency';
import { beginFix, fixGuide } from '../../lib/fixLatencySession';
import type { Problem } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { checksOf } from '../../../core/shared';
import { refKey } from '../../../core/timingSelection';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { CompareStep } from './CompareStep';
import { CorrectionStep } from './CorrectionStep';
import { DiagnosisStep } from './DiagnosisStep';
import { NextDelivery } from './NextDelivery';
import { ReviewStep } from './ReviewStep';

export interface StepProps {
  base: Project;
  draft: FixDraft;
  edit: (change: (d: FixDraft) => FixDraft) => void;
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Find out why', 'What the delay to this receiver is made of, what takes the most of it, and what is not known.'],
  2: ['Choose a correction', 'What could bring it within its limit. The limit itself is not changed here.'],
  3: ['Compare with the design', 'This delivery, every other receiver that is touched, and the bus, as they are and as they would be.'],
  4: ['Review and apply', 'The exact records that change, and what Checks would say.'],
};

/** Guided correction of a delivery, at timing/fix:latency. A command names the path in `target`. */
export function FixLatency({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  const s = fixGuide.use();
  useEffect(() => {
    const { realization, frame, signal, receiver } = target ?? {};
    if (realization && frame && signal && receiver) beginFix(project, { opening, folder: source.folder }, { screen: 'timing', param: signal, target: { realization, frame, signal, receiver } }, { ref: { realization, frame, signal, receiver } });
    // Only when the link arrives, or the draft would be begun again after each edit.
  }, [target]);
  // Back from a setting that was missing. With nothing chosen yet there is nothing to confirm again.
  useEffect(() => {
    const now = fixGuide.current();
    const place = { opening, folder: source.folder };
    if (now && !isChosen(now.draft) && fixGuide.isStale(now, project, place)) fixGuide.recheck(project, place);
  }, [project, opening, source.folder]);
  useEffect(() => { if (fixGuide.current()?.draft.away) fixGuide.edit(({ away: _back, ...d }) => d); }, []);
  return <Guided guide={fixGuide} first={{ origin: { screen: 'timing' } }} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = fixGuide.use()!;
  const deep = step >= 3 || !!confirmed[3];
  const problems = useMemo(() => problemsByStep(base, draft, deep), [base, draft, deep]);
  const states = useMemo(() => fixStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step >= 3 ? reviewFix(base, draft) : undefined), [step >= 3, base, draft]);
  return (
    <Frame
      guide={fixGuide} states={states} problems={problems} head={HEAD} review={step === 4 ? review : undefined}
      apply={(live) => applyFix(live === seen, base, draft, accepted)}
      // No other draft asks for a correction.
      made={() => ({ id: draft.ref?.signal ?? '', edits: [] })}
    >
      {(shown, go) => {
        const props = { base, draft, edit: fixGuide.edit, problems: shown };
        switch (step) {
          case 1: return <DiagnosisStep {...props} />;
          case 2: return <CorrectionStep {...props} />;
          case 3: return review && <CompareStep base={base} draft={draft} edit={fixGuide.edit} review={review} go={go} />;
          case 4: return review && <ReviewStep review={review} accepted={accepted} onAccept={(x) => fixGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

const FROM: Partial<Record<string, string>> = { health: 'Back to Health', checks: 'Back to the finding', timing: 'Back to Timing' };

function Done() {
  const { project } = useProject();
  const { draft, base, origin } = fixGuide.use()!;
  const changes = useMemo(() => reviewFix(base, draft).changes, [base, draft]);
  const ref = draft.ref!;
  const now = useMemo(() => diagnose(project, ref), [project, ref]);
  // The checks as they run on the project now, not as they were foreseen.
  const open = useMemo(() => checksOf(project).findings.filter((f) => (f.rule === 'latency' || f.rule === 'delay-unlimited') && f.targets.some((t) => t.target?.realization && refKey(t.target as typeof ref) === refKey(ref))), [project, ref]);
  const close = () => {
    fixGuide.end();
    const was = (id: string | undefined) => (id === undefined ? id : signalNow(project, id)?.id ?? id);
    navigate(origin.screen, was(origin.param), origin.target && { ...origin.target, ...(origin.target.signal ? { signal: was(origin.target.signal) } : {}) });
  };
  return (
    <Applied
      guide={fixGuide} title={`The correction for ${now.label} is in the working copy`} undo="Undo this correction" onClose={close}
      actions={<><button type="button" className="btn primary" onClick={close}>{FROM[origin.screen] ?? 'Back'}</button><NextDelivery project={project} after={ref} origin={origin} /></>}
    >
      <Panel title="How it stands now" note="Worked out again from the working copy">
        <p>{standing(now.result)}</p>
        <p className="as-hint as-gap">{open.length ? `Checks still reports it: ${open.map((f) => f.text).join(' ')}` : 'Checks finds no late delay on this path.'}</p>
      </Panel>
      <Panel title="What changed"><KeyValue rows={changes.map((c) => [`${c.record}, ${c.field.toLowerCase()}`, `${c.before} to ${c.after}`])} /></Panel>
    </Applied>
  );
}
