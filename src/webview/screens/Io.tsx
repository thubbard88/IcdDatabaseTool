import type { ScreenProps } from '../App';
import { Page, PageHead } from '../components/ui';
import { screenLabel } from '../../core/places';
import { Analog } from './Analog';
import { Discretes } from './Discretes';
import '../components/studioTabs.css';

const LEDE = {
  discretes: 'A discrete is a single wire that is on or off. It has no place on a bus.',
  analog: 'An analog channel carries a value as a voltage or a current, on a wire of its own instead of a place on a bus.',
};

/** Discretes and Analog I/O: the signals that have a wire of their own. */
export function Io({ screen, ...props }: ScreenProps) {
  const which = screen === 'analog' ? 'analog' : 'discretes';
  return (
    <Page>
      <PageHead title={screenLabel(which)} lede={LEDE[which]} />
      {which === 'analog' ? <Analog {...props} /> : <Discretes {...props} />}
    </Page>
  );
}
