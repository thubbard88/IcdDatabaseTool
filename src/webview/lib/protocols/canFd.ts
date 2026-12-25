import { can, canAddress, extendedFrame, identifierLength, idText, idUnread, namesFd } from './can';
import { identifierHelp, limitHelp, LOAD, recorded, samplePointHelp, terminationHelp } from './help';
import { bitLayout, rateText, sizeText, speed, take } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type Reader } from './types';

/** Payloads the 4-bit length code can name: ISO 11898-1:2015, as tabulated by Bosch, "CAN with Flexible Data-Rate" 1.0. */
export const FD_SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
export const FD_PAYLOAD_BYTES = 64;
const nextSize = (bytes: number) => FD_SIZES.find((n) => n >= bytes);

/**
 * Most bits an ISO CAN FD frame can take, split by the rate they are sent at.
 *
 * Stuffed as in classic CAN, from the start of the frame to the end of the data:
 *   at the bit rate, 11-bit: start 1, ID 11, RRS 1, IDE 1, FDF 1, res 1, BRS 1 = 17
 *   at the bit rate, 29-bit: start 1, ID 11, SRR 1, IDE 1, ID 18, RRS 1, FDF 1, res 1, BRS 1 = 36
 *   at the data bit rate: ESI 1, DLC 4, data 8n
 * Then the CRC field, at the data bit rate. It has a fixed stuff bit first and after every 4 bits, whatever they are:
 *   up to 16 bytes: stuff count 4, CRC 17, 6 fixed stuff bits
 *   above 16 bytes: stuff count 4, CRC 21, 7 fixed stuff bits
 *   CRC delimiter 1
 * Then at the bit rate, never stuffed: ACK slot, which can be 2 bits when receivers answer at different times,
 * ACK delimiter 1, end of frame 7, space 3 = 13.
 * The rate changes inside BRS and inside the CRC delimiter. Together those two last one bit of each rate, so
 * counting BRS wholly at one and the delimiter wholly at the other is exact.
 *
 * A stuff bit can follow bit 5 and then every 4 bits. Those before the end of BRS are sent at the bit rate. One that
 * falls due right after BRS is sent at the data bit rate, so it is counted there. One that falls due right after the
 * last data bit is not sent, because the CRC field opens with a fixed one.
 *
 * Ikumapayi et al., "CANASTA: Controller Area Network Authentication Schedulability Timing Analysis", IEEE Trans.
 * Vehicular Technology, equations 12 to 17, https://par.nsf.gov/servlets/purl/10498716. Field sizes also in Linux,
 * include/linux/can/length.h. The text of ISO 11898-1 itself was not available to check against.
 */
export function fdBits(bytes: number, extended: boolean): { nominal: number; data: number } {
  const head = extended ? 36 : 17;
  const body = 5 + 8 * bytes;
  const headStuff = Math.floor((head - 2) / 4);
  const run = head - 1 - 4 * headStuff;
  const bodyStuff = Math.floor((run + body - 1) / 4);
  const crc = bytes <= 16 ? 17 : 21;
  const fixed = 1 + Math.floor((4 + crc) / 4);
  return { nominal: head + headStuff + 13, data: body + bodyStuff + 4 + crc + fixed + 1 };
}

/** No usual value: a bus whose data bit rate nobody has given is not assessed. */
const dataRate = speed('Enter the speed of the data part, for example 2 Mbit/s. Without bit rate switching it is the same as the bit rate.');
export const dataBitRate = (bus: Pick<BusView, 'settings'>) => take(bus, 'Data bit rate', dataRate);

const format: Reader<string> = {
  read: (t) => (/iso/i.test(t) && !/non|not|bosch/i.test(t) ? 'iso' : undefined),
  hint: 'Enter ISO 11898-1. The format before it is not modelled, so load and timing are then not assessed.', usual: 'iso',
};

export const canFd: CompleteEntry = {
  name: 'CAN FD',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    prefix: 'CANFD-', bitRate: 500_000, loadLimitPct: 50, color: '#8fd6e8', fill: '#1f3a42', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '500 kbit/s', reader: speed('Enter a speed, for example 500 kbit/s.'),
        help: {
          text: 'The speed of the start and end of every frame, where the devices decide who sends next.',
          affects: LOAD,
          changes: 'Load and transmission time, together with the data bit rate. Checks compare it with the rates each connected port supports.',
        },
      },
      { label: 'Data bit rate', initial: '2 Mbit/s', reader: dataRate,
        help: {
          text: 'The faster speed of the middle of every frame, which holds the data.',
          affects: LOAD,
          changes: 'Load and transmission time. Every frame is taken to switch to it. If it is below the bit rate or cannot be read, load and timing are not assessed.',
        },
      },
      { label: 'Identifier length', initial: '11-bit', reader: identifierLength, help: identifierHelp },
      { label: 'Frame format', initial: 'ISO 11898-1', reader: format,
        help: {
          text: 'Which form of CAN FD the frames have. ISO 11898-1 is the standard one. The form before it has a different checksum.',
          affects: LOAD,
          changes: 'Load and timing are worked out for ISO 11898-1 only. With any other they are not assessed.',
        },
      },
      { label: 'Sample point', initial: '80%', help: samplePointHelp },
      { label: 'Data sample point', initial: '80%', help: recorded('The same as the sample point, for the bits sent at the data bit rate.') },
      { label: 'Termination', initial: '120 Ω, both ends', help: terminationHelp },
      { label: 'Load limit', initial: '50%', help: limitHelp },
    ],
  },
  kind: (bus) => {
    const data = dataBitRate(bus);
    return bus.bitRate ? `CAN FD, ${rateText(bus.bitRate)}${data ? `, data at ${rateText(data)}` : ''}` : 'CAN FD';
  },
  conflict: (bus) => (bus.bitRate && dataBitRate(bus)! < bus.bitRate ? `Data bit rate of ${bus.name} is below its bit rate` : undefined),
  address: canAddress,
  payload: { limit: () => known({ bytes: FD_PAYLOAD_BYTES, why: 'CAN FD' }), sizes: { next: nextSize, what: 'a CAN FD length' }, mayBeEmpty: true },
  wire: (bus, f) => {
    const extended = extendedFrame(bus, f);
    if (extended === undefined) return idUnread(bus);
    // Fewer bytes than a legal length are sent as the next one, padded.
    const bytes = nextSize(Math.max(0, f.payloadBytes ?? 0));
    if (bytes === undefined) return unassessed(`A frame on ${bus.name} has ${f.payloadBytes} bytes, more than CAN FD can carry.`);
    const { nominal, data } = fdBits(bytes, extended);
    return known([{ what: 'Arbitration and end of frame', bits: nominal, bitRate: bus.bitRate }, { what: 'Data and CRC', bits: data, bitRate: dataBitRate(bus) }]);
  },
  load: undefined,
  loadText: {
    row: (frames, bits) => sizeText(frames, bits) + (bits === undefined ? '' : ' at two rates'),
    total: (bus, l) => `${Number(l.framesPerSecond.toFixed(1))} frames/s at ${rateText(bus.bitRate!)} and ${rateText(dataBitRate(bus)!)}, worst-case bit stuffing`,
  },
  delay: can.delay,
  assumption: (bus) => `Assumes ISO CAN FD frames with ${idText(bus)}, the most stuff bits a frame can need, and every frame switching to the data bit rate.`,
  singleTransmitter: false,
  schedule: undefined,
  packing: { style: 'bits', note: 'Intel byte order; bit 0 is the least significant bit of byte 0. CAN FD has only some payload lengths, so the end of a frame can be spare.' },
  drawing: { layout: bitLayout },
  ports: { accepts: (protocol, variant) => protocol === 'CAN' && namesFd(variant) },
};
