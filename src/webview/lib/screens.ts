import { screenLabel, type Place, type ScreenId } from '../../core/places';

/**
 * Every screen, what it is called, and the group and order it is in. The bar, the side bar, Philosophy and the README all
 * go by this one list. Apart from the router, so that what only needs the names does not bring in React.
 */

export interface ScreenEntry { id: ScreenId; label: string }
export interface ScreenGroup { id: string; label: string; screens: ScreenEntry[] }

const at = (id: ScreenId): ScreenEntry => ({ id, label: screenLabel(id) });

/** What the workbench is about, and the first page of a new project. It is in no group. */
export const ABOUT: ScreenEntry = at('philosophy');

export const GROUPS: ScreenGroup[] = [
  { id: 'descriptions', label: 'Descriptions', screens: [at('descriptions')] },
  {
    id: 'aircraft', label: 'Aircraft',
    screens: [at('devices'), at('buses'), at('discretes'), at('analog'), at('topology')],
  },
  { id: 'catalogue', label: 'Catalogue', screens: [at('signals'), at('messages'), at('routing')] },
  { id: 'analysis', label: 'Analysis', screens: [at('endtoend'), at('health'), at('checks'), at('timing')] },
  { id: 'software', label: 'Software', screens: [at('endpoints'), at('software'), at('requirements'), at('blocks'), at('code')] },
  { id: 'release', label: 'Release', screens: [at('changes'), at('baselines')] },
];

/** The pins of Connections, which have an address of their own, the one of the screen Connectors that was. */
const PINS: ScreenEntry = at('connectors');
/** The entry of the bar that an address is under. */
export const shownAs = (id: ScreenId): ScreenId => (id === 'connectors' ? 'buses' : id);

export const SCREENS: ScreenEntry[] = [ABOUT, ...GROUPS.flatMap((g) => g.screens), PINS];

export const groupOf = (place: Place): ScreenGroup | undefined => GROUPS.find((g) => g.screens.some((x) => x.id === shownAs(place.screen)));
