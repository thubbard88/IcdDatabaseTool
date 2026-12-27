import type { Project } from '../../core/model/types';
import { combineStates, confirmCombination, namesOfAll, newCombination, STEPS, typeOfAll, withPairs, withPorts, type CombineDraft, type CombineStart, type StepId } from './combine';
import { designIn, isApplied, planFor, rebase, reviewCombination } from './combineReview';
import { createGuide, type Origin, type Place } from './guided/session';

/** The draft of the LRUs being combined. */

/** Address of the workflow, below Devices. No device can have a colon in its name. */
export const COMBINE_LRUS = 'combine:lrus';

/** What is filled in when a step is opened. */
function entered(p: Project, x: CombineDraft, step: StepId): CombineDraft {
  const d = designIn(p);
  if (step === 2) return withPorts(d, x);
  if (step === 3) return withPairs(d, x);
  if (step === 5 && !x.name) return { ...x, name: d.deviceTypes?.find((t) => t.id === typeOfAll(d, x))?.name ?? x.typeName };
  return x;
}

export const combineGuide = createGuide<CombineDraft, StepId, CombineStart>({
  key: 'combine-lrus', at: { screen: 'devices', param: COMBINE_LRUS }, noun: 'combination', doing: 'Combining LRUs', steps: STEPS,
  start: (_p, how) => newCombination(how), idOf: (x) => x.model, nameOf: (p, x) => namesOfAll(designIn(p), x) || undefined, isIn: isApplied,
  confirm: (p, x, step, so) => confirmCombination(designIn(p), x, planFor(p, x), step, so), rebase, enter: entered,
  probe: (p, x, so) => { reviewCombination(p, x); combineStates(designIn(p), x, planFor(p, x), so); },
});

/** From Devices, or from an LRU that the others are to be like. */
export const beginCombine = (p: Project, at: Place, origin: Origin, model?: string): void => combineGuide.start(p, at, { origin, how: { model } });
