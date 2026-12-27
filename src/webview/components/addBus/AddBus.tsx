import { useMemo, type ReactNode } from 'react';
import { applyBus, busStates, editsOf, hardwareOf, nameOfBus, problemsByStep, reviewBus, type BusDraft, type StepId } from '../../lib/addBus';
import { busGuide, type BusSession } from '../../lib/addBusSession';
import type { Problem } from '../../lib/guided/steps';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { devicesOn, list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { LruSetup } from '../guided/LruSetup';
import { UnsentOn } from '../installed/Unsent';
import { KeyValue, Panel } from '../ui';
import { ConnectivityStep } from './ConnectivityStep';
import { PortsStep } from './PortsStep';
import { ReviewStep } from './ReviewStep';
import { SettingsStep } from './SettingsStep';

export interface StepProps {
  base: Project;
  draft: BusDraft;
  edit: (change: (d: BusDraft) => BusDraft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the protocol and its settings', 'What kind of bus it is, and the settings its figures rest on.'],
  2: ['Connect the ports', 'Which free ports are wired to it. A port in use stays where it is.'],
  3: ['See what it connects', 'What the bus joins, and what is still open.'],
  4: ['Review and apply', 'The bus, its settings and its connections.'],
};

/** Guided Add bus, at buses/add:bus. */
export function AddBus({ target }: { target?: Target }) {
  const s = busGuide.use();
  return <Guided guide={busGuide} target={target} first={{ origin: { screen: 'buses' } }} done={<Done />}>{s && <Workflow session={s} />}</Guided>;
}

function Workflow({ session: s }: { session: BusSession }) {
  const { base, draft, step, confirmed, accepted, seen, setup } = s;
  const problems = useMemo(() => problemsByStep(base, draft), [base, draft]);
  const states = useMemo(() => busStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  // A bus for another draft is handed back with its wires only.
  const send = !s.caller;
  const review = useMemo(() => (step === 4 ? reviewBus(base, draft, send) : undefined), [step, base, draft, send]);
  return (
    <Frame
      guide={busGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applyBus(live === seen, base, draft, accepted, send)} made={() => ({ id: nameOfBus(draft), edits: editsOf(draft) })}
      setup={setup && [`Define the ports of ${setup.device}`, 'Only what the connection needs. The bus draft is kept as it is.']} besides={draft.staged.length ? 'and everything staged in it' : undefined}
    >
      {(shown, go) => {
        const props = { base, draft, edit: busGuide.edit, problems: shown };
        if (setup) {
          return (
            <LruSetup key={setup.device} device={setup.device} stored={base} hardware={hardwareOf(base, draft)} use={{ sends: true, receives: true, protocols: [draft.protocol] }} onBack={() => busGuide.patch({ setup: undefined })}
              onStage={(edits) => { busGuide.edit((d) => ({ ...d, staged: [...d.staged, ...edits] })); busGuide.patch({ setup: undefined }); }} />
          );
        }
        switch (step) {
          case 1: return <SettingsStep {...props} />;
          case 2: return <PortsStep {...props} seen={seen} ready={!problems[1].length} onSetup={(device) => busGuide.patch({ setup: { device } })} restOpen={s.restOpen} onRest={(restOpen) => busGuide.patch({ restOpen })} />;
          case 3: return <ConnectivityStep base={base} draft={draft} send={send} edit={busGuide.edit} />;
          case 4: return review && <ReviewStep draft={draft} review={review} accepted={accepted} onAccept={(x) => busGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project, opening, source } = useProject();
  const s = busGuide.use()!;
  const bus = project.buses.find((b) => b.id === s.applied?.id);
  if (!bus) return null;
  const away = (screen: 'buses' | 'topology') => { busGuide.end(); navigate(screen, bus.name); };
  return (
    <Applied
      guide={busGuide} title={`${bus.name} is in the working copy`} undo="Undo this bus"
      actions={<>
        <button type="button" className="btn primary" onClick={() => away('buses')}>Open {bus.name}</button>
        <button type="button" className="btn" onClick={() => away('topology')}>See it on Topology</button>
        <button type="button" className="btn" onClick={() => busGuide.open(project, { opening, folder: source.folder }, { origin: s.origin })}>Add another bus</button>
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['Bus', <span className="mono">{bus.id}</span>], ['Kind', bus.kind], ['Connects', list(devicesOn(project, bus.name).map((d) => d.id)) || 'Nothing yet'],
          ...(project.realizations.some((r) => r.bus === bus.name) ? [['Messages', plural(project.realizations.filter((r) => r.bus === bus.name).length, 'message')] as [string, string]]
            : [['Bus load', <span className="warn">Not known, no message is assigned yet</span>] as [string, ReactNode]]),
        ]} />
      </Panel>
      <UnsentOn bus={bus.name} />
    </Applied>
  );
}
