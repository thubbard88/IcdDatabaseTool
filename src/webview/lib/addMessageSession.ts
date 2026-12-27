import type { Project } from '../../core/model/types';
import { confirmMessage, messageStates, nameOfMessage, newMessage, rebaseMessage, reviewMessage, stagedIn, STEPS, takeMade, withPlans, type MessageDraft, type MessageStart, type StepId } from './addMessage';
import type { SetupTarget } from './addSignalRoutes';
import { createGuide, type Origin, type Place, type Session } from './guided/session';

/** The draft of the message being added. */

/** Address of the workflow, below Messages. No message ID has a colon in it. */
export const ADD_MESSAGE = 'add:message';

interface More {
  /** The setup form that is open. */
  setup: SetupTarget;
}
export type MessageSession = Session<MessageDraft, StepId, MessageStart> & Partial<More>;

export const messageGuide = createGuide<MessageDraft, StepId, MessageStart, More>({
  key: 'add-message', at: { screen: 'messages', param: ADD_MESSAGE }, noun: 'message', doing: 'Adding a message', steps: STEPS,
  start: newMessage, idOf: (d) => d.id, nameOf: (_base, d) => nameOfMessage(d) || undefined,
  isIn: (live, d) => live.messages.some((m) => m.id === d.id),
  confirm: confirmMessage, rebase: rebaseMessage, staged: stagedIn, take: takeMade,
  // Step 3 opens with a layout for each bus that has none.
  enter: (base, d, step) => (step === 3 ? withPlans(base, d) : d),
  probe: (base, d, so) => { reviewMessage(base, d); messageStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginMessage = (p: Project, at: Place, origin: Origin, how?: MessageStart): void => messageGuide.start(p, at, { origin, how });
