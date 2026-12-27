import { analogChains, analogChecks, ANALOG_KINDS } from '../analogChecks';
import { rule } from './rule';

/** Analog links. The rules themselves are in core/analogChecks.ts, as Analog I/O shows each case that they looked at. */

/** Several rules in one, which go through the channels together: each says by itself what holds, and gives findings of its own kind. */
export const analog = rule({
  id: 'analog', gives: ANALOG_KINDS, needs: ['required'],
  check: ({ p, required }) => { const { findings, unassessed, passing } = analogChecks(p, required.analog); return { findings, unassessed, passing }; },
});

export const analogChain = rule({ id: 'analog-chain', check: ({ p }) => ({ findings: analogChains(p) }) });
