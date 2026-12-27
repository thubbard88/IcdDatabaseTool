import type { Project } from '../../core/model/types';
import { busStates, confirmBus, editsOf, nameOfBus, newBus, rebaseBus, reviewBus, STEPS, takeMade, type BusDraft, type BusStart, type StepId } from './addBus';
import { withStaged } from '../../core/hardware';
import { createGuide, type Origin, type Place, type Session } from './guided/session';

/** The draft of the bus being added. */

/** Address of the workflow, below Buses. No bus can have a colon in its name. */
export const ADD_BUS = 'add:bus';

interface More {
  /** The device whose ports are being defined inside step 2. */
  setup: { device: string };
  /** The list of LRUs without a free port is open in step 2. */
  restOpen: boolean;
}
export type BusSession = Session<BusDraft, StepId, BusStart> & Partial<More>;

export const busGuide = createGuide<BusDraft, StepId, BusStart, More>({
  key: 'add-bus', at: { screen: 'buses', param: ADD_BUS }, noun: 'bus', doing: 'Adding a bus', steps: STEPS,
  start: newBus, idOf: (d) => d.id, nameOf: (_base, d) => nameOfBus(d) || undefined,
  isIn: (live, d) => live.buses.some((b) => b.id === d.id),
  confirm: confirmBus, rebase: rebaseBus,
  // With the bus in it, so that an LRU that is defined for it can be wired to it at once.
  staged: (base, d) => withStaged(base, editsOf(d)).project,
  take: (d, _ask, { edits }) => takeMade(d, edits),
  probe: (base, d, so) => { reviewBus(base, d); busStates(base, d, so); },
});

/** From a button that starts the workflow. */
export const beginBus = (p: Project, at: Place, origin: Origin, how?: BusStart): void => busGuide.start(p, at, { origin, how });
/**
 * For another workflow that needs a bus, by its key. `ask` says there what the bus was wanted for. It gets back the
 * name of the bus and the edits that make it, with a wire for each port on it.
 */
export const defineBusFor = (key: string, ask: string, p: Project, at: Place, how?: BusStart): void => busGuide.start(p, at, { origin: { screen: 'buses' }, how, caller: { key, ask } });
