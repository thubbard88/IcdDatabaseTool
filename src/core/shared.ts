import type { AnyDesign } from './stored/records';
import type { Project } from './model/types';
import { analogPaths, type AnalogPath } from './analogDelay';
import { boundsFor } from './busBound';
import { eachNamed } from './changeLines';
import { compareDesigns, countRows, pendingChanges, pendingItems, type ChangedItem } from './changes';
import { runChecks, type CheckReport } from './checks';
import { requiredDeliveries, type Deliveries } from './deliveries';
import { healthOf, type Health } from './health';
import { once } from './once';
import { withBusTypes } from './protocols';
import { joinReplaced } from './replacedSignals';
import { projectRequirements, type SignalRequirement } from './requirements';
import { timingPaths, untimed, type TimingPath } from './timing';

/** Results about the whole project that several screens and functions need, worked out once for each version of it. */

const boundsOf = once(boundsFor);
export const pathsOf = once((p: Project): TimingPath[] => timingPaths(p, boundsOf(p)));
export const untimedOf = once((p: Project) => untimed(p, boundsOf(p)));
export const analogOf = once((p: Project): AnalogPath[] => analogPaths(p));
export const deliveriesOf = once((p: Project): Deliveries => requiredDeliveries(p, { paths: pathsOf(p), untimed: untimedOf(p), analog: analogOf(p) }));
export const checksOf = once((p: Project): CheckReport => runChecks(p, deliveriesOf(p)));
export const healthNow = once((p: Project): Health => withBusTypes(p.busTypes, () => healthOf(p, checksOf(p), deliveriesOf(p))));
export const requirementsOf = once((p: Project): SignalRequirement[] => projectRequirements(p));
/** What waits to be committed, as Changes shows it. */
export const pendingOf = once((p: Project): ChangedItem[] => (pendingChanges(p).length ? joinReplaced(eachNamed(pendingItems(p)), p.committed, p) : []));
/** What differs between two versions of the design, put together as on Changes. */
export const comparedOf = (before: AnyDesign, after: AnyDesign): ChangedItem[] => joinReplaced(eachNamed(compareDesigns(before, after)), before, after);
export const pendingCount = (p: Project): number => countRows(pendingOf(p));
