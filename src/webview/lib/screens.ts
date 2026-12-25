import type { ScreenId } from './checks';
import type { Show } from './router';

/**
 * Every screen, what it is called, and the group and order it is in. The bar, the side bar, Philosophy and the README all
 * go by this one list. Apart from the router, so that what only needs the names does not bring in React.
 */

export interface ScreenEntry { id: ScreenId; label: string }
/** A part of a screen that is looked for by a name of its own. */
export interface ScreenPart { label: string; screen: ScreenId; show: Show }
export interface ScreenGroup { id: string; label: string; screens: ScreenEntry[]; parts?: ScreenPart[] }

/** What the workbench is about, and the first page of a new project. It is in no group. */
export const ABOUT: ScreenEntry = { id: 'philosophy', label: 'Philosophy' };

export const GROUPS: ScreenGroup[] = [
  { id: 'define', label: 'Define', screens: [{ id: 'signals', label: 'Signals' }, { id: 'messages', label: 'Messages' }, { id: 'routing', label: 'Routing' }] },
  {
    id: 'hardware', label: 'Hardware',
    screens: [
      { id: 'devices', label: 'Devices' }, { id: 'buses', label: 'Buses' }, { id: 'discretes', label: 'Discretes' }, { id: 'analog', label: 'Analog I/O' },
      { id: 'connectors', label: 'Connectors' }, { id: 'topology', label: 'Topology' },
    ],
    parts: [{ label: 'Interfaces', screen: 'devices', show: 'interfaces' }, { label: 'LRU types', screen: 'devices', show: 'types' }],
  },
  { id: 'analyse', label: 'Analyse', screens: [{ id: 'health', label: 'Health' }, { id: 'checks', label: 'Checks' }, { id: 'timing', label: 'Timing' }] },
  { id: 'software', label: 'Software', screens: [{ id: 'software', label: 'Signal bindings' }, { id: 'requirements', label: 'Requirements' }, { id: 'code', label: 'Code' }] },
  { id: 'release', label: 'Release', screens: [{ id: 'changes', label: 'Changes' }, { id: 'baselines', label: 'Baselines' }] },
];

export const SCREENS: ScreenEntry[] = [ABOUT, ...GROUPS.flatMap((g) => g.screens)];

export const screenLabel = (id: string): string => SCREENS.find((s) => s.id === id)?.label ?? id;
export const groupOf = (id: ScreenId): ScreenGroup | undefined => GROUPS.find((g) => g.screens.some((s) => s.id === id));
