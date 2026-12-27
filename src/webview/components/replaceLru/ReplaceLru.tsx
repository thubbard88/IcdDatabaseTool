import { useEffect, useMemo } from 'react';
import type { Problem } from '../../lib/guided/steps';
import { applyReplacement, problemsByStep, replaceStates, resultId, reviewReplacement, type ReplaceDraft, type StepId } from '../../lib/replaceLru';
import { deviceOf } from '../../../core/lookup';
import { beginReplace, replaceGuide } from '../../lib/replaceLruSession';
import { typeOf } from '../../../core/ports';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { list } from '../../../core/routing';
import { useProject } from '../../model/store';
import type { Project } from '../../../core/model/types';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { ConnectionStep } from './ConnectionStep';
import { HardwareStep } from './HardwareStep';
import { RecordsStep } from './RecordsStep';
import { ReplacementStep } from './ReplacementStep';
import { ReviewStep } from './ReviewStep';

export interface StepProps {
  base: Project;
  draft: ReplaceDraft;
  edit: (change: (d: ReplaceDraft) => ReplaceDraft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the replacement', 'Which hardware comes in, and whether the installed position is still the same LRU afterwards.'],
  2: ['Check the hardware ports', 'What the replacement can do. Connections are only given to ports that can take them.'],
  3: ['Place every connection', 'Each connection of the old hardware goes to a port of the new, is taken off, or stays open on purpose.'],
  4: ['Check sampling and records', 'Values that were entered for the old hardware. Nothing is taken over before you have looked at it.'],
  5: ['Review and apply', 'What the replacement does to every connection, route, delay and generated description.'],
};

/** Guided replacement of an LRU, at devices/replace:lru. A command names the device in `target`. */
export function ReplaceLru({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  useEffect(() => {
    const device = target?.device && deviceOf(project, target.device);
    if (device) beginReplace(project, { opening, folder: source.folder }, device);
    // Only when the link arrives, or the draft would be begun again after each edit.
  }, [target]);
  const s = replaceGuide.use();
  return <Guided guide={replaceGuide} first={{ origin: { screen: 'devices' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = replaceGuide.use()!;
  const problems = useMemo(() => problemsByStep(base, draft), [base, draft]);
  const states = useMemo(() => replaceStates(base, draft, confirmed, problems), [base, draft, confirmed, problems]);
  const review = useMemo(() => (step === 5 ? reviewReplacement(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={replaceGuide} states={states} problems={problems} head={HEAD} review={review}
      // No other draft asks for a replacement, so there is nothing to hand back.
      apply={(live) => applyReplacement(live === seen, base, draft, accepted)} made={() => ({ id: resultId(draft), edits: [] })}
    >
      {(shown, go) => {
        const props = { base, draft, edit: replaceGuide.edit, problems: shown };
        switch (step) {
          case 1: return <ReplacementStep {...props} />;
          case 2: return <HardwareStep {...props} go={go} />;
          case 3: return <ConnectionStep {...props} />;
          case 4: return <RecordsStep {...props} />;
          case 5: return review && <ReviewStep base={base} draft={draft} review={review} accepted={accepted} onAccept={(x) => replaceGuide.patch({ accepted: x })} onStep={go} />;
        }
      }}
    </Frame>
  );
}

function Done() {
  const { project } = useProject();
  const s = replaceGuide.use()!;
  const device = project.devices.find((d) => d.uid === s.applied?.id);
  const uid = device?.uid;
  // Close leads to the device that is there now. When this is undone, that is the old one again.
  useEffect(() => {
    const { origin } = replaceGuide.current()!;
    if (uid) replaceGuide.patch({ origin: { screen: 'devices', param: uid } });
    return () => replaceGuide.patch({ origin });
  }, [uid]);
  if (!device) return null;
  const type = typeOf(project, device);
  const works = device.ports.filter((x) => x.bus && type?.ports.some((y) => y.id === x.portId));
  const open = device.ports.filter((x) => x.bus && !works.includes(x));
  return (
    <Applied
      guide={replaceGuide} title={`${device.id} has its new hardware in the working copy`} undo="Undo this replacement"
      actions={<button type="button" className="btn primary" onClick={() => { replaceGuide.end(); navigate('devices', device.uid); }}>Open {device.id}</button>}
    >
      <Panel title="What it is now">
        <KeyValue rows={[
          ['LRU', <span className="mono">{device.uid}</span>], ['LRU type', type?.name],
          ['Wired', works.length ? list(works.map((x) => `${x.name} to ${x.bus}`)) : 'No port'],
          ...(open.length ? [['Still open', <span className="warn">{list(open.map((x) => `${x.name} on ${x.bus}`))}</span>] as [string, React.ReactNode]] : []),
          ['Read rate', device.sampling?.rateHz ? `${device.sampling.rateHz} Hz` : <span className="warn">Not known</span>],
        ]} />
      </Panel>
    </Applied>
  );
}
