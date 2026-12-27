import { useMemo } from 'react';
import { messageIdOf, signalOf } from '../../lib/addSignal';
import { applyDraft, problemsByStep, reviewOf, stepStates, type StepId } from '../../lib/addSignalReview';
import { checkRoutes } from '../../lib/addSignalRoutes';
import { definitionMade, editDraft, endDraft, patchSession, signalGuide, type Session } from '../../lib/addSignalSession';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list, messageById, signalById, subscribersOf } from '../../../core/routing';
import { userOf, withoutVariable } from '../../../core/signalCatalogue';
import { useProject } from '../../model/store';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { calledWithSource } from '../../../core/sources';
import { FrameStep } from './FrameStep';
import { MessageStep } from './MessageStep';
import { ReviewStep } from './ReviewStep';
import { RouteStep } from './RouteStep';
import { Setup } from './Setup';
import { Definition, SignalStep } from './SignalStep';
import { EditsPanel, FindingsPanel } from '../guided/ReviewParts';

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Define the signal', 'What the value means, how finely it is known and how often it is needed. How it is sent comes later.'],
  2: ['Choose the message', 'Which message carries it, which LRU publishes that message and which receive it.'],
  3: ['Check the physical route', 'Whether the publisher can reach each receiver over a bus. Define only what is missing.'],
  4: ['Assign it to a frame', 'Where the value sits on each bus, and how it is encoded.'],
  5: ['Review and apply', 'What changes, and what it does to delay, load and the other signals.'],
};

/** The message is somebody else's to define. */
const ALONE: typeof HEAD = { ...HEAD, 5: ['Review the definition', 'What the signal is. Its place in a frame follows in the message it is for.'] };

/** Guided Add signal, at signals/add-signal. */
export function AddSignal({ target }: { target?: Target }) {
  const s = signalGuide.use();
  return <Guided guide={signalGuide} first={{ origin: { screen: 'signals' } }} target={target} done={s && <Done session={s} />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: Session }) {
  const { base, draft, step, setup } = s;
  const check = useMemo(() => checkRoutes(base, draft), [base, draft]);
  const problems = useMemo(() => problemsByStep(base, draft, check), [base, draft, check]);
  const states = useMemo(() => stepStates(base, draft, s.confirmed, check, problems), [base, draft, s.confirmed, check, problems]);
  const defined = signalOf(base, draft);
  const review = useMemo(() => (step === 5 ? reviewOf(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={signalGuide} states={states} problems={problems} head={draft.alone ? ALONE : HEAD} review={review} apply={(live) => applyDraft(live, base, draft, s.accepted)} made={() => definitionMade(base, draft)}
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
          case 5: return review && (draft.alone ? (
            <div className="as-body two">
              <div className="as-main">
                {defined && <Panel title={defined.name} note={draft.signal.mode === 'new' ? 'New definition' : 'From the catalogue'}><Definition signal={defined} /></Panel>}
                <FindingsPanel review={review} accepted={s.accepted} onAccept={(accepted) => patchSession({ accepted })} onStep={go} />
              </div>
              <aside className="as-side" aria-label="About the change"><EditsPanel of={review} /></aside>
            </div>
          ) : <ReviewStep base={base} draft={draft} review={review} accepted={s.accepted} onAccept={(accepted) => patchSession({ accepted })} onStep={go} />);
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
  const unmapped = message ? withoutVariable(project, message.id, id) : [];
  const away = (screen: 'signals' | 'software' | 'changes', param?: string) => { endDraft(); navigate(screen, param); };
  const frames = Object.values(s.draft.assignments).filter((a) => project.realizations.some((r) => r.id === a.realizationId && r.frames.some((f) => f.id === a.frameId && f.signalIds?.includes(id))));
  return (
    <Applied
      guide={signalGuide} title={`${signal?.name ?? id} is in the working copy`} undo="Undo this signal"
      actions={<>
        <button type="button" className="btn primary" onClick={() => away('signals', id)}>Open signal</button>
        <button type="button" className="btn" onClick={() => away('software', unmapped[0]?.device)}>Map software variables</button>
        <button type="button" className="btn" onClick={() => away('changes')}>Review changes</button>
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['Signal', <span className="mono">{id}</span>], ['Message', message && calledWithSource(project, message)],
          ['Received by', message ? list(subscribersOf(project, message)) : undefined],
          ['Sent on', frames.map((a) => <div key={a.bus}>{a.bus}, {a.label ? `label ${a.label}` : a.address || 'no ID'}, {a.rateHz} Hz</div>)],
          ['Software variables', unmapped.length ? <span className="warn">Pending in {list(unmapped.map(userOf))}</span> : 'Complete'],
        ]} />
      </Panel>
    </Applied>
  );
}
