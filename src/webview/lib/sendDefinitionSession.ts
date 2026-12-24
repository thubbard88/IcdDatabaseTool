import type { Project } from '../model/types';
import { createGuide, type Origin, type Place } from './guided/session';
import { definitionRevision } from './instances/values';
import { confirmSend, lookUp, newSend, rebaseSend, reviewSend, sendStates, STEPS, type SendDraft, type SendStart, type StepId } from './sendDefinition';

/** Address of the workflow, below Messages. No message ID has a colon in it. */
export const SEND_DEFINITION = 'send:definition';

export const sendGuide = createGuide<SendDraft, StepId, SendStart>({
  key: 'send-definition', at: { screen: 'messages', param: SEND_DEFINITION }, noun: 'message', doing: 'Sending an existing definition', steps: STEPS,
  start: newSend, idOf: (d) => d.id, nameOf: (base, d) => definitionRevision(lookUp(base, d).d, d.revision)?.name,
  isIn: (live, d) => live.messages.some((m) => m.id === d.id),
  confirm: confirmSend, rebase: rebaseSend,
  probe: (base, d, so) => { reviewSend(base, d); sendStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginSend = (p: Project, at: Place, origin: Origin, how?: SendStart): void => sendGuide.start(p, at, { origin, how });
