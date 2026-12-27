import type { CompleteEntry } from './types';

/** One wire for each signal. It carries no frames, so most rules have nothing to say, which is not the same as unknown. */
export const discrete: CompleteEntry = {
  name: 'Discrete',
  screen: 'discretes',
  carries: 'levels',
  defaults: undefined,
  kind: () => 'Discrete',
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
