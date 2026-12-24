import type { ScreenId } from './checks';

/** Every screen and what it is called. Apart from the router, so that what only needs the names does not bring in React. */
export const SCREENS: { id: ScreenId; label: string }[] = [
  { id: 'philosophy', label: 'Philosophy' },
  { id: 'signals', label: 'Signals' },
  { id: 'messages', label: 'Messages' },
  { id: 'devices', label: 'Devices' },
  { id: 'buses', label: 'Buses' },
  { id: 'discretes', label: 'Discretes' },
  { id: 'analog', label: 'Analog I/O' },
  { id: 'connectors', label: 'Connectors' },
  { id: 'topology', label: 'Topology' },
  { id: 'routing', label: 'Routing' },
  { id: 'timing', label: 'Timing' },
  { id: 'software', label: 'Software' },
  { id: 'requirements', label: 'Requirements' },
  { id: 'code', label: 'Code' },
  { id: 'health', label: 'Health' },
  { id: 'checks', label: 'Checks' },
  { id: 'changes', label: 'Changes' },
  { id: 'baselines', label: 'Baselines' },
];
