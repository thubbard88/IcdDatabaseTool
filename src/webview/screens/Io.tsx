import type { ScreenProps } from '../App';
import { IoTabs } from '../components/IoTabs';
import { Page, PageHead } from '../components/ui';
import { Analog } from './Analog';
import { Discretes } from './Discretes';

/**
 * Discretes and Analog I/O under one heading. Both routes lead here, and this
 * is the same component for both, so the frame stays put when the tab changes.
 */
export function Io({ screen, ...props }: ScreenProps) {
  return (
    <Page>
      <PageHead
        title="Discretes and analog I/O"
        lede="Signals that have a wire of their own instead of a place on a bus. A discrete is a single wire that is on or off. An analog channel carries a value as a voltage or a current."
      />
      <IoTabs active={screen === 'analog' ? 'analog' : 'discretes'} />
      {screen === 'analog' ? <Analog {...props} /> : <Discretes {...props} />}
    </Page>
  );
}
