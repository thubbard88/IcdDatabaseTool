import { parseBitRate } from '../busEdit';
import { bitLayout, bytesText, numberAddress } from './read';
import { known, none, type CompleteEntry } from './types';

/** Start bit, 8 data bits, stop bit. */
const BITS_PER_BYTE = 10;
/** Our own choice for auto-assign: the protocol sets no largest frame. */
const PACKED_BYTES = 64;

export const rs422: CompleteEntry = {
  name: 'RS-422',
  screen: 'buses',
  defaults: {
    prefix: 'RS422-', bitRate: 115_200, loadLimitPct: 70, color: '#b8c0cc', fill: '#2a2d34', rateLabel: 'Baud rate',
    settings: [
      { label: 'Baud rate', initial: '115200', problem: (t) => (parseBitRate(t) === undefined ? 'Enter a speed, for example 250 kbit/s.' : undefined) },
      { label: 'Data bits', initial: '8' },
      { label: 'Parity', initial: 'None' },
      { label: 'Stop bits', initial: '1' },
      { label: 'Duplex', initial: 'Full, point to point' },
      { label: 'Load limit', initial: '70%' },
    ],
  },
  kind: (bus) => (bus.bitRate ? `RS-422, ${bus.bitRate} baud` : 'RS-422'),
  unreadable: () => undefined,
  address: numberAddress('frame ID', '0x0001', () => 0xffffffff),
  payload: {
    limit: () => none('RS-422 is a stream of bytes and sets no largest frame.'),
    text: (n) => (n === undefined ? undefined : bytesText(n)),
  },
  wire: (bus, f) => {
    const bits = (f.payloadBytes ?? 0) * BITS_PER_BYTE;
    return known({ bits, ms: bus.bitRate && (bits / bus.bitRate) * 1000, parts: [{ what: 'Bytes', bits, bitRate: bus.bitRate }] });
  },
  load: undefined,
  loadText: {
    row: ([first], bits) => `${bytesText(first.payloadBytes ?? 0)}, ${bits} bits`,
    total: (bus) => `of ${((bus.bitRate ?? 0) / BITS_PER_BYTE).toLocaleString('en-US').replace(/,/g, ' ')} bytes/s at ${BITS_PER_BYTE} bit times per byte`,
  },
  delay: { kind: 'unknown', reason: (bus) => `The order in which ${bus.name} sends its frames is not recorded.` },
  assumption: () => known('Assumes one start bit, 8 data bits and one stop bit, with no gap between bytes.'),
  singleTransmitter: false,
  packing: () => known({ style: 'bits', capacityBits: PACKED_BYTES * 8, payloadFor: (n) => (n <= PACKED_BYTES ? Math.max(1, n) : undefined) }),
  drawing: { layout: bitLayout },
  ports: {},
};
