import { useEffect, useMemo } from 'react';
import { applyRate, problemsByStep, rateStates, reviewRate, signalNow, type RateDraft, type StepId } from '../../lib/changeRate';
import { beginRate, rateGuide } from '../../lib/changeRateSession';
import type { Problem } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { CompareStep } from './CompareStep';
import { FramesStep } from './FramesStep';
import { RateStep } from './RateStep';
import { ReviewStep } from './ReviewStep';

export interface StepProps {
  base: Project;
  draft: RateDraft;
  edit: (change: (d: RateDraft) => RateDraft) => void;
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Propose a rate', 'How often the signal has to be updated is one thing, and how often a frame is sent is another. This step is about the first.'],
  2: ['Choose the frames to change', 'A frame keeps its rate unless you choose it here. Every signal in it gets the new rate too.'],
  3: ['Compare with the design', 'Every receiver and bus that the change touches, as it is and as it would be.'],
  4: ['Review and apply', 'The exact records that change, and what Checks would say.'],
};

/** Guided change of a rate, at signals/change:rate. A command names the signal in `target`. */
export function ChangeRate({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  useEffect(() => {
    if (target?.signal) beginRate(project, { opening, folder: source.folder }, { screen: 'signals', param: target.signal }, { signal: target.signal });
    // Only when the link arrives, or the draft would be begun again after each edit.
  }, [target]);
  const s = rateGuide.use();
  return <Guided guide={rateGuide} first={{ origin: { screen: 'signals' } }} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = rateGuide.use()!;
  const deep = step >= 3 || !!confirmed[3];
  const problems = useMemo(() => problemsByStep(base, draft, deep), [base, draft, deep]);
  const states = useMemo(() => rateStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step >= 3 ? reviewRate(base, draft) : undefined), [step >= 3, base, draft]);
  return (
    <Frame
      guide={rateGuide} states={states} problems={problems} head={HEAD} review={step === 4 ? review : undefined}
      apply={(live) => applyRate(live === seen, base, draft, accepted)}
      // No other draft asks for a rate.
      made={() => ({ id: draft.signalId, edits: [] })}
    >
      {(shown, go) => {
        const props = { base, draft, edit: rateGuide.edit, problems: shown };
        switch (step) {
          case 1: return <RateStep {...props} />;
          case 2: return <FramesStep {...props} />;
          case 3: return review && <CompareStep base={base} draft={draft} edit={rateGuide.edit} review={review} go={go} />;
          case 4: return review && <ReviewStep review={review} accepted={accepted} onAccept={(x) => rateGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project } = useProject();
  const s = rateGuide.use()!;
  const { draft, base, origin } = s;
  const changes = useMemo(() => reviewRate(base, draft).changes, [base, draft]);
  const signal = signalNow(project, draft.signalId);
  if (!signal) return null;
  // A committed signal was replaced, so what was open under its old ID is now under the new one.
  const moved = signal.id !== draft.signalId;
  const target = draft.ref && { ...draft.ref, signal: signal.id };
  const close = () => {
    rateGuide.end();
    const was = (id: string | undefined) => (id === draft.signalId ? signal.id : id);
    navigate(origin.screen, was(origin.param), origin.target && { ...origin.target, signal: was(origin.target.signal) });
  };
  return (
    <Applied
      guide={rateGuide} title={`The rate of ${signal.name} is changed in the working copy`} undo="Undo this change" onClose={close}
      actions={<button type="button" className="btn primary" onClick={() => { rateGuide.end(); navigate('timing', signal.id, { ...(target ?? { signal: signal.id }), tab: 'latency' }); }}>Open its timing</button>}
    >
      <Panel title="What changed">
        <KeyValue rows={changes.map((c) => [`${c.record}, ${c.field.toLowerCase()}`, `${c.before} to ${c.after}`])} />
        {moved && <p className="as-hint as-gap">{draft.signalId} is retired and stays in the catalogue.</p>}
      </Panel>
    </Applied>
  );
}
