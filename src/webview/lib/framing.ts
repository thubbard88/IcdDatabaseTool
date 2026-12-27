import type { Bus } from '../../core/model/types';
import { assumption, payloadLimit as limitOf, valueOf } from '../../core/protocols';

/** What the registry says about the framing of a bus, for views that show nothing where there is nothing to show. */

export { carriesFrames, limitUnread, notAssessed } from '../../core/protocols';

/** Largest payload of one frame. Undefined when the protocol sets none, and also when nobody knows: ask the registry to tell the two apart. */
export const payloadLimit = (bus: Bus): { bytes: number; why: string } | undefined => valueOf(limitOf(bus));

/** What the load and timing figures of one bus take for granted. Undefined when there are none. */
export const loadAssumption = (bus: Bus): string | undefined => valueOf(assumption(bus));
