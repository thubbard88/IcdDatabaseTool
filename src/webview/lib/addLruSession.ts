import { confirmLru, editsOf, lruStates, nameOfLru, newLru, rebaseLru, reviewLru, STEPS, takeBus, type LruDraft, type LruStart, type StepId } from './addLru';
import type { Project } from '../../core/model/types';
import { withStaged } from '../../core/hardware';
import { createGuide, type Origin, type Place } from './guided/session';

/** The draft of the LRU being added. */

/** Address of the workflow, below Devices. No device can have a colon in its name. */
export const ADD_LRU = 'add:lru';

export const lruGuide = createGuide<LruDraft, StepId, LruStart>({
  key: 'add-lru', at: { screen: 'devices', param: ADD_LRU }, noun: 'LRU', doing: 'Adding an LRU', steps: STEPS,
  start: newLru, idOf: (d) => d.ids.device, nameOf: (_base, d) => nameOfLru(d) || undefined,
  isIn: (live, d) => live.devices.some((x) => x.uid === d.ids.device),
  confirm: confirmLru, rebase: rebaseLru, staged: (base, d) => withStaged(base, editsOf(base, d)).project,
  take: (d, _ask, { edits }) => takeBus(d, edits),
  mend: (d) => { d.staged ??= []; },
  probe: (base, d, so) => { reviewLru(base, d); lruStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginLru = (p: Project, at: Place, origin: Origin, how?: LruStart): void => lruGuide.start(p, at, { origin, how });
/** For a draft that names an LRU nobody has defined. It gets the LRU back, and stays as it is meanwhile. `ask` says there what it is for, where a name does not. */
export const defineLruFor = (key: string, p: Project, at: Place, name: string, ask = name): void => lruGuide.start(p, at, { origin: { screen: 'devices' }, how: { name }, caller: { key, ask } });
