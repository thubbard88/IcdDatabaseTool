import type { Project } from '../model/types';
import { pendingItems, type ChangedItem } from './changes';
import { runChecks, type CheckReport } from './checks';
import { once } from './once';
import { timingPaths, type TimingPath } from './timing';

/** Results about the whole project that several screens and functions need, worked out once for each version of it. */

export const pathsOf = once((p: Project): TimingPath[] => timingPaths(p));
export const checksOf = once((p: Project): CheckReport => runChecks(p));
export const pendingOf = once((p: Project): ChangedItem[] => pendingItems(p));
