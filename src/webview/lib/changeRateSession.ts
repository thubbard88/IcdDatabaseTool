import type { Project } from '../../core/model/types';
import { confirmRate, newRate, rateIsIn, rateStates, rebaseRate, reviewRate, STEPS, type RateDraft, type RateStart, type StepId } from './changeRate';
import { createGuide, type Origin, type Place } from './guided/session';
import { signalById } from '../../core/routing';

/** The draft of the rate being changed. */

/** Address of the workflow, below Signals. No signal ID has a colon in it. */
export const CHANGE_RATE = 'change:rate';

export const rateGuide = createGuide<RateDraft, StepId, RateStart>({
  key: 'change-rate', at: { screen: 'signals', param: CHANGE_RATE }, noun: 'rate change', doing: 'Changing a rate', steps: STEPS,
  start: newRate, idOf: (d) => d.signalId, nameOf: (base, d) => signalById(base, d.signalId)?.name,
  isIn: rateIsIn, confirm: confirmRate, rebase: rebaseRate,
  probe: (base, d, so) => { reviewRate(base, d); rateStates(base, d, so); },
});

/** From a button that starts the workflow. `origin` is where it goes back to, with the exact record that was open there. */
export const beginRate = (p: Project, at: Place, origin: Origin, how: RateStart): void => rateGuide.start(p, at, { origin, how });
