import type { Project, SignalBinding, SoftwareMapping } from '../../../core/model/types';
import { once } from '../once';
import { takesOpen } from '../sources';
import { BUILT_IN_TARGETS } from './data';
import { bindingsInUse } from './follow';
import { pathKey, pathsOfLru, placeOf, placeRecords, type Missing, type SignalPath, type ValuePaths } from './paths';
import { signalVariables } from '../discreteVariables';

/**
 * Names that wait: nobody has said which path they are for, and their value is there
 * (docs/design/signal-bindings.md, section 4, "Names without a path"). They are on no row of the grid, so the page shows
 * them at the head of their signal, and where nothing carries the signal in its line "No path yet".
 */

/** A name of flight software, with its simulation name, or a signal binding. */
export type Name = SoftwareMapping | SignalBinding;
export const isBinding = (x: Name): x is SignalBinding => 'target' in x;
export const targetOf = (x: Name): string => (isBinding(x) ? x.target : BUILT_IN_TARGETS[0].id);
/** What it says, or what it is without a name. */
export const nameText = (x: Name): string => (isBinding(x) ? x.path : x.variable || x.simulation || x.requirement) || 'a record without a name';

export interface Waiting {
  record: Name;
  /** The value it is for, by its key. */
  value: string;
  /** The LRU, by name. */
  lru: string;
  /** The paths it could be for. None: nothing carries the signal yet. */
  choices: SignalPath[];
  /** Those of them that no other name of its target has. */
  free: SignalPath[];
  /** Those that a fault in the wiring takes away. */
  missing: Missing[];
}

/** The value of a name. One of flight software that says no source is for any value that has none of its own. */
function valueOf(p: Project, values: ValuePaths[], x: Name, choices: SignalPath[]): ValuePaths | undefined {
  const mine = values.filter((v) => v.value.signal.id === x.signalId);
  const exact = mine.find((v) => v.value.subscription === x.subscriptionId);
  if (exact || isBinding(x) || x.subscriptionId !== undefined) return exact;
  return mine.find((v) => v.paths.some((path) => choices.includes(path))) ?? mine.find((v) => v.value.messages.some((m) => takesOpen(p, v.value.device.id, x.signalId, m.id))) ?? mine[0];
}

export const waitingNames = once((p: Project): Waiting[] => {
  const [variables, bindings] = [placeRecords(p, signalVariables(p)), placeRecords(p, bindingsInUse(p))];
  return [variables, bindings].flatMap(({ on, off }) => {
    return off.flatMap(({ record, place }): Waiting[] => {
      if (place.at === 'gone') return [];
      // The mark hides what the wiring takes away, so it is asked for without it.
      const open = placeOf(p, { ...record, unassigned: undefined });
      const values = pathsOfLru(p, record.device);
      const known = 'choices' in place ? place.choices : [];
      const own = valueOf(p, values, record, known);
      // A variable that names no source, where every source has one of its own by now: any path of the signal can be meant.
      const choices = known.length || isBinding(record) || record.subscriptionId !== undefined ? known : values.filter((v) => v.value.signal.id === record.signalId).flatMap((v) => v.paths);
      if (!own) return [];
      const target = targetOf(record);
      return [{
        record, value: own.value.key, lru: own.value.device.id, choices, missing: ('missing' in open && open.missing) || [],
        free: choices.filter((path) => !on.get(pathKey(path))?.some((x) => targetOf(x) === target)),
      }];
    });
  });
});

const byValue = once((p: Project) => {
  const out = new Map<string, Waiting[]>();
  for (const x of waitingNames(p)) { const own = out.get(x.value); if (own) own.push(x); else out.set(x.value, [x]); }
  return out;
});
/** Those of one value, by its key. */
export const waitingAt = (p: Project, value: string): Waiting[] => byValue(p).get(value) ?? [];
