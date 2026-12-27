import { useMemo } from 'react';
import { applyLru, editsOf, lruStates, nameOfLru, problemsByStep, reviewLru, type LruDraft, type StepId } from '../../lib/addLru';
import { lruGuide } from '../../lib/addLruSession';
import { ratesText } from '../../../core/interfaces';
import { typeOf } from '../../../core/ports';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list, plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { PortType, Project } from '../../../core/model/types';
import type { Problem } from '../../lib/guided/steps';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { DeviceStep } from './DeviceStep';
import { PortsStep } from './PortsStep';
import { ReviewStep } from './ReviewStep';
import { WiringStep } from './WiringStep';

export interface StepProps {
  base: Project;
  draft: LruDraft;
  edit: (change: (d: LruDraft) => LruDraft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Name the LRU and its hardware', 'What it is called here, what it is, and the LRU type that says what hardware it is.'],
  2: ['List the physical ports', 'What the hardware can do, whether a port is used or not. What each is wired to comes next.'],
  3: ['Set sampling and wiring', 'How this LRU reads its inputs, and which of its ports are wired to a bus. A port can stay free.'],
  4: ['Review and apply', 'The LRU, its hardware, and what it is connected to.'],
};

/** What a port can do, in one line for a table. Not defined is said, never left out. */
export const portFacts = (x: PortType, rated: boolean) => ({
  protocol: x.variant ? `${x.protocol}, ${x.variant}` : x.protocol, direction: x.direction, rates: !rated ? 'None' : x.rates?.length ? ratesText(x.rates) : undefined,
});

/** Guided Add LRU, at devices/add:lru. */
export function AddLru({ target }: { target?: Target }) {
  const s = lruGuide.use();
  return <Guided guide={lruGuide} first={{ origin: { screen: 'devices' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted } = lruGuide.use()!;
  const problems = useMemo(() => problemsByStep(base, draft), [base, draft]);
  const states = useMemo(() => lruStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 4 ? reviewLru(base, draft) : undefined), [step, base, draft]);
  const { seen } = lruGuide.use()!;
  return (
    <Frame
      guide={lruGuide} states={states} problems={problems} head={HEAD} review={review}
      apply={(live) => applyLru(live === seen, base, draft, accepted)} made={() => ({ id: nameOfLru(draft), edits: editsOf(base, draft) })}
    >
      {(shown, go) => {
        const props = { base, draft, edit: lruGuide.edit, problems: shown };
        switch (step) {
          case 1: return <DeviceStep {...props} />;
          case 2: return <PortsStep {...props} go={go} />;
          case 3: return <WiringStep {...props} />;
          case 4: return review && <ReviewStep base={base} draft={draft} review={review} accepted={accepted} onAccept={(x) => lruGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project, opening, source } = useProject();
  const s = lruGuide.use()!;
  const device = project.devices.find((d) => d.uid === s.applied?.id);
  if (!device) return null;
  const type = typeOf(project, device);
  const wired = device.ports.filter((x) => x.bus);
  const free = (type?.ports.length ?? 0) - wired.length;
  return (
    <Applied
      guide={lruGuide} title={`${device.id} is in the working copy`} undo="Undo this LRU"
      actions={<>
        <button type="button" className="btn primary" onClick={() => { lruGuide.end(); navigate('devices', device.id); }}>Open {device.id}</button>
        {type && <button type="button" className="btn" onClick={() => lruGuide.open(project, { opening, folder: source.folder }, { origin: s.origin, how: { typeId: type.id } })}>Add another {type.name}</button>}
      </>}
    >
      <Panel title="What was added">
        <KeyValue rows={[
          ['LRU', <span className="mono">{device.uid}</span>], ['LRU type', type?.name],
          ['Wired', wired.length ? list(wired.map((x) => `${x.name} to ${x.bus}`)) : 'No port yet'], ['Free', plural(free, 'port')],
          ['Read rate', device.sampling?.rateHz ? `${device.sampling.rateHz} Hz` : <span className="warn">Not known</span>],
        ]} />
      </Panel>
    </Applied>
  );
}
