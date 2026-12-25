import type { ScreenId } from './checks';
import type { Show, Target } from './router';

/**
 * Every screen, what it is called, and the group and order it is in. The bar, the side bar, Philosophy and the README all
 * go by this one list. Apart from the router, so that what only needs the names does not bring in React.
 */

export interface ScreenEntry { id: ScreenId; label: string }
/** A part of a screen that is looked for by a name of its own. */
/** A part of a screen that is listed by a name of its own. `record` is the target that opens the same part. */
export interface ScreenPart { label: string; screen: ScreenId; show: Show; record: 'type' | 'interface' }
export interface ScreenGroup { id: string; label: string; screens: ScreenEntry[]; parts?: ScreenPart[] }

/** What the workbench is about, and the first page of a new project. It is in no group. */
export const ABOUT: ScreenEntry = { id: 'philosophy', label: 'Philosophy' };

export const GROUPS: ScreenGroup[] = [
  {
    id: 'descriptions', label: 'Descriptions', screens: [{ id: 'descriptions', label: 'LRU descriptions' }],
    parts: [{ label: 'LRU types', screen: 'devices', show: 'types', record: 'type' }, { label: 'Interfaces', screen: 'devices', show: 'interfaces', record: 'interface' }],
  },
  {
    id: 'aircraft', label: 'Aircraft',
    screens: [
      { id: 'devices', label: 'Installed LRUs' }, { id: 'buses', label: 'Connections' },
      { id: 'discretes', label: 'Discretes' }, { id: 'analog', label: 'Analog I/O' }, { id: 'topology', label: 'Topology' },
    ],
  },
  { id: 'catalogue', label: 'Catalogue', screens: [{ id: 'signals', label: 'Signals' }, { id: 'messages', label: 'Messages' }, { id: 'routing', label: 'Routing' }] },
  { id: 'analysis', label: 'Analysis', screens: [{ id: 'endtoend', label: 'End to end' }, { id: 'health', label: 'Health' }, { id: 'checks', label: 'Checks' }, { id: 'timing', label: 'Timing' }] },
  { id: 'software', label: 'Software', screens: [{ id: 'software', label: 'Signal bindings' }, { id: 'requirements', label: 'Requirements' }, { id: 'code', label: 'Code' }] },
  { id: 'release', label: 'Release', screens: [{ id: 'changes', label: 'Changes' }, { id: 'baselines', label: 'Baselines' }] },
];

/** The pins of Connections, which have an address of their own, the one of the screen Connectors that was. */
const PINS: ScreenEntry = { id: 'connectors', label: 'Connections' };
/** The entry of the bar that an address is under. */
export const shownAs = (id: ScreenId): ScreenId => (id === 'connectors' ? 'buses' : id);

export const SCREENS: ScreenEntry[] = [ABOUT, ...GROUPS.flatMap((g) => g.screens), PINS];

export const screenLabel = (id: string): string => SCREENS.find((s) => s.id === id)?.label ?? id;
/** What an address says of the place it names. */
export interface Place { screen: ScreenId; param?: string; target?: Target }

/** The part that an address names. One that names a record is that record's page, and no part. */
export const partOf = (at: Place): ScreenPart | undefined => (at.param !== undefined ? undefined
  : GROUPS.flatMap((g) => g.parts ?? []).find((x) => x.screen === at.screen && (at.target?.show === x.show || at.target?.[x.record] !== undefined)));

export function groupOf(at: Place): ScreenGroup | undefined {
  const part = partOf(at);
  return GROUPS.find((g) => (part ? g.parts?.includes(part) : g.screens.some((s) => s.id === shownAs(at.screen))));
}
