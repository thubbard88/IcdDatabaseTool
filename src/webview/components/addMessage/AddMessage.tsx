import { useMemo, useState } from 'react';
import { applyMessage, checkMessage, mapMessage, mappingOf, mappingText, messageStates, problemsByStep, reviewMessage, asSignalDraft, type MessageDraft, type StepId } from '../../lib/addMessage';
import { messageGuide, type MessageSession } from '../../lib/addMessageSession';
import { frameAddress, frameName } from '../../../core/frames';
import type { Problem } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { busByName, list, messageById, publishersOf, realizationsOf, subscribersOf } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Setup } from '../addSignal/Setup';
import { Applied, Frame, Guided } from '../guided/Guided';
import { Pick } from '../guided/fields';
import { KeyValue, Panel } from '../ui';
import { ContentStep } from './ContentStep';
import { FramesStep } from './FramesStep';
import { ReviewStep } from './ReviewStep';
import { RouteStep } from './RouteStep';

export interface StepProps {
  base: Project;
  draft: MessageDraft;
  edit: (change: (d: MessageDraft) => MessageDraft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Name the message and choose its signals', 'What belongs together, and which requirements ask for it. How it is sent comes later.'],
  2: ['Choose the LRUs and the route', 'Who publishes it, who receives it, and the buses that join them.'],
  3: ['Lay out the frames', 'The frames on each bus, and the place and encoding of each signal in them.'],
  4: ['Review and apply', 'What arrives where, and what the message does to load and delay.'],
};

/** Guided Add message, at messages/add:message. */
export function AddMessage({ target }: { target?: Target }) {
  const s = messageGuide.use();
  return <Guided guide={messageGuide} target={target} first={{ origin: { screen: 'messages' } }} done={<Done />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: MessageSession }) {
  const { base, draft, step, confirmed, accepted, seen, setup } = s;
  const check = useMemo(() => checkMessage(base, draft), [base, draft]);
  const mapped = useMemo(() => mapMessage(draft, check), [draft, check]);
  const problems = useMemo(() => problemsByStep(base, draft, check, mapped), [base, draft, check, mapped]);
  const states = useMemo(() => messageStates(base, draft, confirmed, check, problems), [base, draft, confirmed, check, problems]);
  const review = useMemo(() => (step === 4 ? reviewMessage(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={messageGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applyMessage(live === seen, base, draft, accepted)} made={() => ({ id: draft.id, edits: [] })}
      setup={setup && ['Complete a definition', 'Only what the route needs. The message draft is kept as it is.']} besides={draft.staged.length ? 'and everything staged in it' : undefined}
    >
      {(shown, go, tries) => {
        const props = { base, draft, edit: messageGuide.edit, problems: shown };
        if (setup) {
          return (
            <Setup key={JSON.stringify(setup)} base={check.project} stored={base} draft={asSignalDraft(draft, draft.signals[0] ?? '')} check={check} target={setup} onBack={() => messageGuide.patch({ setup: undefined })}
              onStage={(edits) => { messageGuide.edit((d) => ({ ...d, staged: [...d.staged, ...edits] })); messageGuide.patch({ setup: undefined }); }} />
          );
        }
        switch (step) {
          case 1: return <ContentStep {...props} staged={check.staged} />;
          case 2: return <RouteStep {...props} check={check} onSetup={(t) => messageGuide.patch({ setup: t })} />;
          case 3: return <FramesStep {...props} check={check} mapped={mapped} live={problems[3]} tries={tries} />;
          case 4: return review && <ReviewStep draft={draft} review={review} accepted={accepted} onAccept={(x) => messageGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project, opening, source } = useProject();
  const s = messageGuide.use()!;
  const m = messageById(project, s.applied?.id ?? '');
  const mapping = useMemo(() => m && mappingOf(project, m.id), [project, m]);
  const [picked, setPicked] = useState('');
  if (!m || !mapping) return null;
  const frames = realizationsOf(project, m.id).flatMap((r) => r.frames.map((f) => {
    const bus = busByName(project, r.bus);
    return { r, f, name: `${r.bus}, ${[frameName(bus, f), frameAddress(bus, f)].filter(Boolean).join(', ') || f.id}` };
  }));
  const at = frames.find((x) => x.f.id === picked) ?? frames[0];
  const away = (target?: Target) => { messageGuide.end(); navigate('messages', m.id, target); };
  return (
    <Applied
      guide={messageGuide} title={`${m.name} is in the working copy`} undo="Undo this message"
      actions={<>
        <button type="button" className="btn primary" onClick={() => away(at && { realization: at.r.id, frame: at.f.id })}>{at ? 'Open the message at this frame' : 'Open the message'}</button>
        <button type="button" className="btn" onClick={() => messageGuide.open(project, { opening, folder: source.folder }, { origin: s.origin })}>Add another message</button>
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['Message', <span className="mono">{m.id}</span>], ['Published by', list(publishersOf(project, m))], ['Received by', list(subscribersOf(project, m))],
          ['Mapping', <span className={mapping.state === 'complete' ? 'ok' : 'warn'}>{mappingText(mapping)}, {mapping.carried} of {mapping.deliveries.length} deliveries carried</span>],
        ]} />
        {frames.length > 1 && (
          <div className="as-form as-gap">
            <Pick field="open-frame" label="Frame to open" value={at.f.id} problems={[]} onChange={setPicked}>{frames.map((x) => <option key={x.f.id} value={x.f.id}>{x.name}</option>)}</Pick>
          </div>
        )}
        {!frames.length && <p className="as-hint as-gap">It has no frame on any bus yet. Give it one from Messages.</p>}
      </Panel>
    </Applied>
  );
}
