import type { Project } from '../../core/model/types';
import { emptySignal, messageIdOf, provisional, signalIdOf, signalOf } from './addSignal';
import { withProposals, type Draft } from './addSignalFrames';
import { confirm, newDraft, rebase, reviewOf, STEPS, stepsOf, stepStates, type SignalStart, type StepId } from './addSignalReview';
import type { SetupTarget } from './addSignalRoutes';
import { withStaged } from '../../core/hardware';
import { createGuide, type Made, type Origin, type Place, type Session as Any } from './guided/session';
import type { View } from '../../core/signalCatalogue';

/** The draft of the signal being added. */

/** Address of the workflow, below Signals. No signal ID looks like it. */
export const ADD_SIGNAL = 'add-signal';

interface More {
  /** Search and sorting of the catalogue, put back on return. */
  view: View;
  /** The setup form that is open. */
  setup: SetupTarget;
}
export type Session = Any<Draft, StepId, SignalStart> & Partial<More>;

/** Started from a message, by its ID, that message is chosen. */
export const signalGuide = createGuide<Draft, StepId, SignalStart, More>({
  key: ADD_SIGNAL, at: { screen: 'signals', param: ADD_SIGNAL }, noun: 'signal', doing: 'Adding a signal', steps: STEPS, stepsOf,
  start: newDraft, idOf: signalIdOf, nameOf: (base, d) => signalOf(base, d)?.name,
  isIn: (live, d) => (d.alone ? live.signals.some((s) => s.id === signalIdOf(d)) : live.messages.some((m) => m.id === messageIdOf(d) && m.signalIds.includes(signalIdOf(d)))),
  confirm, rebase,
  // Step 4 opens with a proposal for each bus that has none.
  enter: (base, d, step) => (step === 4 ? withProposals(base, d) : d),
  staged: (base, d) => withStaged(base, d.staged).project,
  take: (d, ask, { id, edits }) => (!edits.some((e) => e.kind === 'device' && e.id === id) ? { ...d, staged: [...d.staged, ...edits] } : {
    ...d, staged: [...d.staged, ...edits],
    // The LRU may have been given another name than the one it was asked for by.
    message: { ...d.message, publisher: d.message.publisher === ask ? id : d.message.publisher, receivers: d.message.receivers.map((x) => (x === ask ? id : x)) },
  }),
  // A field that came after the draft was kept is blank.
  mend: (d) => { d.signal = { ...emptySignal(), ...d.signal }; },
  probe: (base, d, so) => { reviewOf(base, d); stepStates(base, d, so); },
}, ['view']);

export const currentDraft = signalGuide.current;
export const endDraft = signalGuide.end;
export const editDraft = signalGuide.edit;
export const patchSession = signalGuide.patch;

/** LRUs the draft names that are neither in the project nor staged. */
export const unmade = (base: Project, d: Draft): string[] => provisional(withStaged(base, d.staged).project, d);

/** From a button that starts the workflow. */
export const beginDraft = (p: Project, at: Place, origin: Origin, more: { messageId?: string; view?: View } = {}): void =>
  signalGuide.start(p, at, { origin, ...(more.messageId ? { how: more.messageId } : {}) }, { view: more.view });

/** For the draft of a message that needs a signal nobody has defined. It gets the definition back and puts it in the message itself. */
export const defineSignalFor = (key: string, p: Project, at: Place): void => signalGuide.start(p, at, { origin: { screen: 'signals' }, how: { alone: true }, caller: { key, ask: 'signal' } });
/** What such a draft hands back. One that chose a signal from the catalogue has nothing to add. */
export function definitionMade(base: Project, d: Draft): Made {
  const signal = signalOf(base, d);
  return { id: signalIdOf(d), edits: d.signal.mode === 'new' && signal ? [{ kind: 'signal', signal }] : [] };
}
