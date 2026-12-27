import type { ScreenId } from '../../core/checks';
import type { Target } from './router';

/**
 * Every screen, what it is called, and the group and order it is in. The bar, the side bar, Philosophy and the README all
 * go by this one list. Apart from the router, so that what only needs the names does not bring in React.
 */

export interface ScreenEntry { id: ScreenId; label: string }
export interface ScreenGroup { id: string; label: string; screens: ScreenEntry[] }

/** What the workbench is about, and the first page of a new project. It is in no group. */
export const ABOUT: ScreenEntry = { id: 'philosophy', label: 'Philosophy' };

export const GROUPS: ScreenGroup[] = [
  { id: 'descriptions', label: 'Descriptions', screens: [{ id: 'descriptions', label: 'LRU descriptions' }] },
  {
    id: 'aircraft', label: 'Aircraft',
    screens: [
      { id: 'devices', label: 'Installed LRUs' }, { id: 'buses', label: 'Connections' },
      { id: 'discretes', label: 'Discretes' }, { id: 'analog', label: 'Analog I/O' }, { id: 'topology', label: 'Topology' },
    ],
  },
  { id: 'catalogue', label: 'Catalogue', screens: [{ id: 'signals', label: 'Signals' }, { id: 'messages', label: 'Messages' }, { id: 'routing', label: 'Routing' }] },
  { id: 'analysis', label: 'Analysis', screens: [{ id: 'endtoend', label: 'End to end' }, { id: 'health', label: 'Health' }, { id: 'checks', label: 'Checks' }, { id: 'timing', label: 'Timing' }] },
  { id: 'software', label: 'Software', screens: [{ id: 'endpoints', label: 'Endpoints' }, { id: 'software', label: 'Signal bindings' }, { id: 'requirements', label: 'Requirements' }, { id: 'code', label: 'Code' }] },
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

export const groupOf = (at: Place): ScreenGroup | undefined => GROUPS.find((g) => g.screens.some((x) => x.id === shownAs(at.screen)));
