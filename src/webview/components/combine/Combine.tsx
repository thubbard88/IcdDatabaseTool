import { useEffect, useMemo } from 'react';
import { combineStates, namesOfAll, type CombineDraft, type Plan, type StepId } from '../../lib/combine';
import { applyCombination, designIn, planFor, reviewCombination } from '../../lib/combineReview';
import { beginCombine, combineGuide } from '../../lib/combineSession';
import type { Problem } from '../../lib/guided/steps';
import { deviceName, deviceOf, interfaceRevision } from '../../../core/instances/values';
import type { InstanceDesign } from '../../../core/instances/types';
import { deviceOf as deviceNamed } from '../../../core/lookup';
import { navigate } from '../../lib/router';
import type { Target } from '../../../core/places';
import { plural } from '../../../core/routing';
import { useProject } from '../../model/store';
import { Applied, Frame, Guided } from '../guided/Guided';
import { KeyValue, Panel } from '../ui';
import { DifferencesStep } from './DifferencesStep';
import { HardwareStep } from './HardwareStep';
import { InterfaceStep } from './InterfaceStep';
import { LrusStep } from './LrusStep';
import { MessagesStep } from './MessagesStep';
import { NamesStep } from './NamesStep';
import { ReviewStep } from './ReviewStep';
import './combine.css';

export interface StepProps {
  d: InstanceDesign;
  draft: CombineDraft;
  plan: Plan;
  edit: (change: (x: CombineDraft) => CombineDraft) => void;
  /** Problems to show: none until someone tried to go on. */
  problems: Problem[];
}

const HEAD: Record<StepId, [title: string, lede: string]> = {
  1: ['Choose the LRUs', 'LRUs of one kind that were entered one by one. They become installations of one description.'],
  2: ['Match the hardware', 'One LRU type for all of them, and which port of it each of their ports is.'],
  3: ['Match the messages', 'Which message of each LRU is the same as one of the first. Proposed from the signals and layouts, never from a name.'],
  4: ['Settle the differences', 'What the messages say differently, and what becomes of it.'],
  5: ['Define the description', 'What each LRU may set for itself, and what an LRU of this kind can do without.'],
  6: ['Look at the names', 'Every name that changes in the workbench and in generated code.'],
  7: ['Review and apply', 'What is shared afterwards. Everything is still sent and received as it is now.'],
};
const CHANGED: typeof HEAD = { ...HEAD, 7: ['Review and apply', 'What is shared afterwards. Not everything would be sent and received as it is now.'] };

/** Makes LRUs that were entered one by one installations of one interface, at devices/combine:lrus. A command names the first in `target`. */
export function Combine({ target }: { target?: Target }) {
  const { project, opening, source } = useProject();
  useEffect(() => {
    const device = target?.device && deviceNamed(project, target.device);
    if (device) beginCombine(project, { opening, folder: source.folder }, { screen: 'devices', param: device.uid ?? device.id }, device.uid);
    // Only when the link arrives, or the draft would be begun again after each edit.
  }, [target]);
  const s = combineGuide.use();
  return <Guided guide={combineGuide} first={{ origin: { screen: 'devices' } }} target={target} done={<Done />}>{s && <Workflow />}</Guided>;
}

function Workflow() {
  const { base, draft, step, confirmed, accepted, seen } = combineGuide.use()!;
  const d = designIn(base);
  const plan = planFor(base, draft);
  const states = useMemo(() => combineStates(d, draft, plan, confirmed), [d, draft, plan, confirmed]);
  const review = useMemo(() => (step === 7 ? reviewCombination(base, draft) : undefined), [step, base, draft]);
  return (
    <Frame
      guide={combineGuide} states={states} problems={plan.problems} head={review && !review.same ? CHANGED : HEAD} review={review}
      // No other draft asks for this, so there is nothing to hand back.
      apply={(live) => applyCombination(live === seen, base, draft, accepted)} made={() => ({ id: draft.model, edits: [] })}
    >
      {(shown, go) => {
        const props = { d, draft, plan, edit: combineGuide.edit, problems: shown };
        const body = () => { switch (step) {
          case 1: return <LrusStep {...props} />;
          case 2: return <HardwareStep {...props} />;
          case 3: return <MessagesStep {...props} />;
          case 4: return <DifferencesStep {...props} go={go} />;
          case 5: return <InterfaceStep {...props} />;
          case 6: return <NamesStep plan={plan} />;
          case 7: return review && <ReviewStep d={d} draft={draft} review={review} accepted={accepted} onAccept={(x) => combineGuide.patch({ accepted: x })} onStep={go} />;
        } };
        return <div className="combine">{body()}</div>;
      }}
    </Frame>
  );
}

function Done() {
  const { project } = useProject();
  const { draft } = combineGuide.use()!;
  const d = designIn(project);
  const model = deviceOf(d, draft.model);
  const pin = interfaceRevision(d, model?.interfaceRevision);
  if (!model || !pin) return null;
  return (
    <Applied
      guide={combineGuide} title={`${namesOfAll(d, draft)} have one description in the working copy`} undo="Undo all of it"
      actions={<button type="button" className="btn primary" onClick={() => { combineGuide.end(); navigate('devices', draft.model); }}>Open {deviceName(d, draft.model)}</button>}
    >
      <Panel title="What it is now">
        <KeyValue rows={[
          ['Description', `${pin.name} ${pin.label}`], ['LRUs that have it', plural(d.devices.filter((x) => x.interfaceRevision === pin.id).length, 'LRU')],
          ['LRU type', d.deviceTypes?.find((t) => t.id === model.typeId)?.name], ['Sends', plural(pin.outputs.length, 'message')], ['Needs', plural(pin.inputs.length, 'need')],
        ]} />
        <p className="as-hint as-gap">An edit of a shared message now reaches all of them. To take one LRU out again, open it and use This installation.</p>
      </Panel>
    </Applied>
  );
}
