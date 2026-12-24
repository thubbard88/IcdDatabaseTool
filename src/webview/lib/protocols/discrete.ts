import { none, type CompleteEntry } from './types';

/** One wire for each signal. It carries no frames, so most rules have nothing to say, which is not the same as unknown. */
export const discrete: CompleteEntry = {
  name: 'Discrete',
  screen: 'discretes',
  defaults: undefined,
  kind: () => 'Discrete',
  unreadable: () => undefined,
  address: undefined,
  payload: undefined,
  wire: undefined,
  load: undefined,
  loadText: undefined,
  delay: undefined,
  assumption: () => none('Discrete links carry no frames.'),
  singleTransmitter: false,
  packing: undefined,
  drawing: undefined,
  ports: {},
};
