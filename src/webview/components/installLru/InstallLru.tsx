import { useMemo } from 'react';
import { applyInstall, installProblems, installStates, lookUp, reviewInstall, stagedEdits, type InstallDraft, type LruForm, type Setup, type StepId } from '../../lib/installLru';
import { installGuide } from '../../lib/installLruSession';
import type { Problem } from '../../lib/guided/steps';
import { navigate, type Target } from '../../lib/router';
import { list, plural } from '../../lib/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { LruSetup } from '../guided/LruSetup';
import { KeyValue, Panel } from '../ui';
import { LrusStep } from './LrusStep';
import { ReviewStep } from './ReviewStep';
import { TrafficStep } from './TrafficStep';
import { WiresStep } from './WiresStep';

export interface StepProps {
  at: Setup;
  draft: InstallDraft;
  edit: (change: (d: InstallDraft) => InstallDraft) => void;
  /** Changes one LRU of the draft. */
  editLru: (id: string, change: (x: LruForm) => LruForm) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
  /** The project without what the draft has staged. */
  base: Project;
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the interface and name the LRUs', 'The interface says what each LRU sends and needs. Install one, or several alike at once.'],
  2: ['Wire the ports', 'Which bus each port of each LRU is on. A port can stay free.'],
  3: ['Set what each sends and reads', 'Where each message goes out, under which address, who reads it, and the source of each input.'],
  4: ['Review and apply', 'What is installed, what it sends and reads, and what that does to the findings.'],
};
const editLru: StepProps['editLru'] = (id, change) => installGuide.edit((d) => ({ ...d, lrus: d.lrus.map((x) => (x.id === id ? change(x) : x)) }));

/** Install from an interface, at devices/install:lru. */
export function InstallLru({ target }: { target?: Target }) {
  const s = installGuide.use();
  return <Guided guide={installGuide} first={{ origin: { screen: 'devices' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen, setup } = installGuide.use()!;
  const at = useMemo(() => lookUp(base, draft), [base, draft]);
  const problems = useMemo(() => installProblems(base, draft), [base, draft]);
  const states = useMemo(() => installStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 4 ? reviewInstall(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={installGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applyInstall(live === seen, base, draft, accepted)} made={() => ({ id: '', edits: [] })}
      setup={setup && [`Add a port to ${setup.device}`, 'Only what the connection needs. The draft is kept as it is.']}
    >
      {(shown, go) => {
        const props = { base, at, draft, edit: installGuide.edit, editLru, problems: shown };
        if (setup) {
          return (
            <LruSetup key={setup.device} device={setup.device} stored={base} hardware={at.p} use={{ sends: false, receives: true, protocols: [setup.protocol] }} onBack={() => installGuide.patch({ setup: undefined })}
              onStage={(edits) => { installGuide.edit((d) => ({ ...d, staged: [...stagedEdits(d), ...edits] })); installGuide.patch({ setup: undefined }); }} />
          );
        }
        switch (step) {
          case 1: return <LrusStep {...props} />;
          case 2: return <WiresStep {...props} />;
          case 3: return <TrafficStep {...props} />;
          case 4: return review && <ReviewStep at={at} draft={draft} review={review} accepted={accepted} onAccept={(x) => installGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project, opening, source } = useProject();
  const s = installGuide.use()!;
  const made = project.devices.filter((d) => s.draft.lrus.some((x) => x.id === d.uid));
  const at = lookUp(project, s.draft);
  const ids = new Set(made.map((d) => d.uid));
  const messages = at.d.messages.filter((m) => m.publisher !== undefined && ids.has(m.publisher));
  const sent = at.d.realizations.filter((r) => messages.some((m) => m.id === r.messageId));
  const reads = at.d.subscriptions.filter((x) => ids.has(x.device));
  const readers = at.d.subscriptions.filter((x) => messages.some((m) => m.id === x.messageId));
  return (
    <Applied
      guide={installGuide} title={`${list(made.map((d) => d.id))} ${made.length === 1 ? 'is' : 'are'} in the working copy`} undo={made.length === 1 ? 'Undo this LRU' : 'Undo these LRUs'}
      actions={<>
        {made.map((d) => <button key={d.uid} type="button" className="btn" onClick={() => { installGuide.end(); navigate('devices', d.id); }}>Open {d.id}</button>)}
        <button type="button" className="btn" onClick={() => installGuide.open(project, { opening, folder: source.folder }, { origin: s.origin, how: { revision: s.draft.revision } })}>Install more</button>
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['Interface', at.own && `${at.own.name} ${at.own.label}`], ['LRUs', list(made.map((d) => d.id))], ['Messages', plural(messages.length, 'message')],
          ['Sent', plural(sent.length, 'message on a bus', 'messages on a bus')], ['Received by others', plural(readers.length, 'subscription')], ['Sources', plural(reads.length, 'subscription')],
        ]} />
      </Panel>
    </Applied>
  );
}
