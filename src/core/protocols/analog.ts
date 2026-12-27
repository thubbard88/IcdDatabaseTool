import type { CompleteEntry } from './types';

/** One wire pair for each analog signal: channels, and no frames. Their figures are worked out in lib/analog*.ts. */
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
  schedule: undefined,
  packing: undefined,
  drawing: undefined,
  ports: {},
};
