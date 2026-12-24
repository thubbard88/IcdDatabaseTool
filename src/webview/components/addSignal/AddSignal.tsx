import { useEffect, useMemo } from 'react';
import { messageIdOf } from '../../lib/addSignal';
import { applyDraft, problemsByStep, reviewOf, stepStates, type StepId } from '../../lib/addSignalReview';
import { checkRoutes } from '../../lib/addSignalRoutes';
import { editDraft, endDraft, patchSession, signalGuide, type Session } from '../../lib/addSignalSession';
import { navigate, type Target } from '../../lib/router';
import { deviceById, list, messageById, publishersOf, signalById, subscribersOf } from '../../lib/routing';
import { useProject } from '../../model/store';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { FrameStep } from './FrameStep';
import { MessageStep } from './MessageStep';
import { ReviewStep } from './ReviewStep';
import { RouteStep } from './RouteStep';
import { Setup } from './Setup';
import { SignalStep } from './SignalStep';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Define the signal', 'What the value means, how finely it is known and how often it is needed. How it is sent comes later.'],
  2: ['Choose the message', 'Which message carries it, which LRU publishes that message and which receive it.'],
  3: ['Check the physical route', 'Whether the publisher can reach each receiver over a bus. Define only what is missing.'],
  4: ['Assign it to a frame', 'Where the value sits on each bus, and how it is encoded.'],
  5: ['Review and apply', 'What changes, and what it does to delay, load and the other signals.'],
};

/** Guided Add signal, at signals/add-signal. */
export function AddSignal({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  const s = signalGuide.use();
  // Asked for from the Command Palette. What is not finished is gone on with; what is, or was never begun, makes room.
  useEffect(() => {
    const place = { opening, folder: source.folder };
    if (target?.show === 'new' && s && (signalGuide.isApplied(s, project) || (!signalGuide.isModified(s) && signalGuide.isStale(s, project, place)))) signalGuide.open(project, place, { origin: { screen: 'signals' } });
    // Only when the link arrives, or a signal could never be seen to have been added.
  }, [target]);
  return <Guided guide={signalGuide} first={{ origin: { screen: 'signals' } }} done={s && <Done session={s} />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: Session }) {
  const { base, draft, step, setup } = s;
  const check = useMemo(() => checkRoutes(base, draft), [base, draft]);
  const problems = useMemo(() => problemsByStep(base, draft, check), [base, draft, check]);
  const states = useMemo(() => stepStates(base, draft, s.confirmed, check, problems), [base, draft, s.confirmed, check, problems]);
  const review = useMemo(() => (step === 5 ? reviewOf(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={signalGuide} states={states} problems={problems} head={HEAD} review={review} apply={(live) => applyDraft(live, base, draft, s.accepted)} made={() => ({ id: messageIdOf(draft), edits: [] })}
      setup={setup && ['Complete a definition', 'Only what the route needs. The signal draft is kept as it is.']} besides={draft.staged.length ? 'and everything staged in it' : undefined}
    >
      {(shown, go) => {
        const props = { base, draft, edit: editDraft, problems: shown };
        if (setup) {
          return (
            <Setup key={JSON.stringify(setup)} {...{ base, draft, check }} target={setup} onBack={() => patchSession({ setup: undefined })}
              onStage={(edits) => { editDraft((d) => ({ ...d, staged: [...d.staged, ...edits] })); patchSession({ setup: undefined }); }} />
          );
        }
        switch (step) {
          case 1: return <SignalStep {...props} />;
          case 2: return <MessageStep {...props} />;
          case 3: return <RouteStep {...props} check={check} onSetup={(t) => patchSession({ setup: t })} />;
          case 4: return <FrameStep draft={draft} edit={editDraft} check={check} />;
          case 5: return review && <ReviewStep base={base} draft={draft} review={review} accepted={s.accepted} onAccept={(accepted) => patchSession({ accepted })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done({ session: s }: { session: Session }) {
  const { project } = useProject();
  const { id } = s.applied!;
  const signal = signalById(project, id);
  const message = messageById(project, messageIdOf(s.draft));
  const users = message ? [...publishersOf(project, message), ...subscribersOf(project, message)] : [];
  const unmapped = users.filter((d) => deviceById(project, d) && !project.mappings.some((m) => m.device === d && m.signalId === id && m.variable));
  const away = (screen: 'signals' | 'software' | 'changes', param?: string) => { endDraft(); navigate(screen, param); };
  const frames = Object.values(s.draft.assignments).filter((a) => project.realizations.some((r) => r.id === a.realizationId && r.frames.some((f) => f.id === a.frameId && f.signalIds?.includes(id))));
  return (
    <Applied
      guide={signalGuide} title={`${signal?.name ?? id} is in the working copy`} undo="Undo this signal"
      actions={<>
        <button type="button" className="btn primary" onClick={() => away('signals', id)}>Open signal</button>
        <button type="button" className="btn" onClick={() => away('software', unmapped[0])}>Map software variables</button>
        <button type="button" className="btn" onClick={() => away('changes')}>Review changes</button>
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['Signal', <span className="mono">{id}</span>], ['Message', message?.name],
          ['Received by', message ? list(subscribersOf(project, message)) : undefined],
          ['Sent on', frames.map((a) => <div key={a.bus}>{a.bus}, {a.label ? `label ${a.label}` : a.address || 'no ID'}, {a.rateHz} Hz</div>)],
          ['Software variables', unmapped.length ? <span className="warn">Pending in {list(unmapped)}</span> : 'Complete'],
        ]} />
      </Panel>
    </Applied>
  );
}
