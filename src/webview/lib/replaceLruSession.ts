import type { Project } from '../../core/model/types';
import { createGuide, type Place } from './guided/session';
import {
  confirmReplacement, isReplaced, nameOfReplaced, newReplacement, rebaseReplacement, replaced, replaceStates, resultId, reviewReplacement, STEPS, withSuggestions, type ReplaceDraft, type ReplaceStart, type StepId,
} from './replaceLru';

/** The draft of the LRU being replaced. */

/** Address of the workflow, below Devices. No device can have a colon in its name. */
export const REPLACE_LRU = 'replace:lru';

export const replaceGuide = createGuide<ReplaceDraft, StepId, ReplaceStart>({
  key: 'replace-lru', at: { screen: 'devices', param: REPLACE_LRU }, noun: 'replacement', doing: 'Replacing an LRU', steps: STEPS,
  start: newReplacement, idOf: resultId, nameOf: nameOfReplaced, isIn: isReplaced,
  confirm: confirmReplacement, rebase: rebaseReplacement, staged: replaced,
  enter: (base, d, step) => (step === 3 ? withSuggestions(base, d) : d),
  probe: (base, d, so) => { reviewReplacement(base, d); replaceStates(base, d, so); },
});

/** From a device: its hardware is to be replaced. */
export const beginReplace = (p: Project, at: Place, device: { id: string; uid?: string }): void =>
  replaceGuide.start(p, at, { origin: { screen: 'devices', param: device.uid ?? device.id }, how: { device: device.uid } });
