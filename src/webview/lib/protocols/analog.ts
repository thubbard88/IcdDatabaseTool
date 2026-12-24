import type { CompleteEntry } from './types';

/**
 * One wire pair for each analog signal: channels, and no frames.
 *
 * Not registered yet. Until the Analog I/O screen is there, registering it would offer a port and accept a folder that
 * nothing can show. Add it to the list in index.ts together with that screen.
 */
export const analog: CompleteEntry = {
  name: 'Analog',
  screen: 'analog',
  carries: 'channels',
  defaults: undefined,
  // Voltage or current belongs to the channels, so a link keeps the line it was made with.
  kind: () => 'Analog',
  conflict: undefined,
  address: undefined,
  payload: undefined,
  wire: undefined,
  load: undefined,
  loadText: undefined,
  delay: undefined,
  assumption: undefined,
  singleTransmitter: false,
  packing: undefined,
  drawing: undefined,
  ports: {},
};
