import { duplexHelp, limitHelp, LOAD, speedHelp } from './help';
import { bitLayout, numberAddress, oneRate, orderNotRecorded, quantity, sizeText, speed, take, within } from './read';
import { known, none, unassessed, type BusView, type CompleteEntry, type Reader } from './types';

/** Our own choice for auto-assign: the protocol sets no largest frame. */
const PACKED_BYTES = 64;

const dataBits: Reader<number> = { read: (t) => within(quantity(t, /^(data\s+)?bits?$/i), (n) => Number.isInteger(n) && n >= 5 && n <= 9), hint: 'Enter a number from 5 to 9.', usual: 8 };
/** The number of parity bits. */
const parity: Reader<number> = { read: (t) => (/^\s*(none|no|n|off)\s*$/i.test(t) ? 0 : /^\s*(even|odd|mark|space|[eoms])\s*$/i.test(t) ? 1 : undefined), hint: 'Enter None, Even, Odd, Mark or Space.', usual: 0 };
const stopBits: Reader<number> = { read: (t) => within(quantity(t, /^(stop\s+)?bits?$/i), (n) => [1, 1.5, 2].includes(n)), hint: 'Enter 1, 1.5 or 2.', usual: 1 };

/** Bit times of one byte, start bit included. NaN when a setting cannot be read. */
const byteTime = (bus: BusView) => 1 + (take(bus, 'Data bits', dataBits) ?? NaN) + (take(bus, 'Parity', parity) ?? NaN) + (take(bus, 'Stop bits', stopBits) ?? NaN);

export const rs422: CompleteEntry = {
  name: 'RS-422',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    prefix: 'RS422-', bitRate: 115_200, loadLimitPct: 70, color: '#b8c0cc', fill: '#2a2d34', rateLabel: 'Baud rate',
    settings: [
      { label: 'Baud rate', initial: '115200', reader: speed('Enter a speed, for example 115200.'), help: speedHelp('How many bits the link sends in a second.') },
      { label: 'Data bits', initial: '8', reader: dataBits,
        help: {
          text: 'How many bits of data each character carries.',
          affects: LOAD,
          changes: 'Load and transmission time. Every payload byte is counted as one start bit, these bits, parity and stop bits.',
        },
      },
      { label: 'Parity', initial: 'None', reader: parity,
        help: {
          text: 'An extra bit in each character, so that a receiver can notice an error.',
          affects: LOAD,
          changes: 'Load and transmission time. Any choice but None adds one bit to every byte. Odd and even count the same.',
        },
      },
      { label: 'Stop bits', initial: '1', reader: stopBits,
        help: {
          text: 'The quiet time that ends each character: 1, 1.5 or 2 bits.',
          affects: LOAD,
          changes: 'Load and transmission time. They are added to every byte: with 8 data bits and no parity, a byte takes 10 bits with one stop bit and 11 with two, start bit included.',
        },
      },
      { label: 'Duplex', initial: 'Full, point to point', help: duplexHelp },
      { label: 'Load limit', initial: '70%', help: limitHelp },
    ],
  },
  kind: (bus) => (bus.bitRate ? `RS-422, ${bus.bitRate} baud` : 'RS-422'),
  conflict: undefined,
  address: numberAddress('frame ID', '0x0001'),
  framing: true,
  payload: { limit: () => none('RS-422 is a stream of bytes and sets no largest frame.') },
  wire: (bus, f) => {
    const each = { bytes: f.payloadBytes ?? 0, bits: byteTime(bus) };
    return Number.isNaN(each.bits) ? unassessed(`The settings of a byte on ${bus.name} cannot be read.`) : known(oneRate(bus, 'Bytes', each.bytes * each.bits).map((w) => ({ ...w, each })));
  },
  load: undefined,
  loadText: {
    row: sizeText,
    total: (bus) => `of ${Math.floor(bus.bitRate! / byteTime(bus)).toLocaleString('en-US').replace(/,/g, ' ')} bytes/s at ${byteTime(bus)} bit times per byte`,
  },
  delay: orderNotRecorded('RS-422 has no priority. The one sender decides the order, which is not recorded here.'),
  assumption: (bus) => {
    const stop = take(bus, 'Stop bits', stopBits);
    return `Assumes one start bit, ${take(bus, 'Data bits', dataBits)} data bits${take(bus, 'Parity', parity) ? ', one parity bit' : ''} and ${stop === 1 ? 'one stop bit' : `${stop} stop bits`}, with no gap between bytes.`;
  },
  singleTransmitter: false,
  schedule: undefined,
  packing: {
    style: 'bits', capacityBits: PACKED_BYTES * 8,
    note: 'RS-422 sets no byte order, so this proposal uses little-endian, with bit 0 the least significant bit of byte 0. Confirm it with both units. Sync, length and checksum bytes are not drawn; add them to the layout as protocol fields.',
  },
  drawing: { layout: bitLayout },
  ports: {},
};
