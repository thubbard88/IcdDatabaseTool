import { identifierHelp, limitHelp, LOAD, samplePointHelp, speedHelp, terminationHelp } from './help';
import { bitLayout, kbit, numberAddress, oneRate, parseAddress, rateText, sizeText, speed, take, textOf } from './read';
import { known, unassessed, type AddressRule, type BusView, type CompleteEntry, type FrameView, type Reader } from './types';

export const CLASSIC_PAYLOAD_BYTES = 8;
/** Largest 11-bit identifier. A larger one can only be sent in an extended frame. */
export const MAX_STANDARD_ID = 0x7ff;

/** The number of bits. */
export const identifierLength: Reader<number> = { read: (t) => (/(^|\D)29(\D|$)/.test(t) ? 29 : /(^|\D)11(\D|$)/.test(t) ? 11 : undefined), hint: 'Enter 11-bit or 29-bit.', usual: 11 };
const idBits = (bus: Pick<BusView, 'settings'>) => take(bus, 'Identifier length', identifierLength);

/** Whether a bus, or one frame on it, uses 29-bit identifiers. Undefined when the setting cannot be read. */
export const extendedBus = (bus: Pick<BusView, 'settings'>) => idBits(bus) === 29;
export function extendedFrame(bus: BusView, f: FrameView): boolean | undefined {
  // An ID too large for 11 bits is an error on an 11-bit bus, but it can only be sent as an extended frame.
  return idBits(bus) === undefined ? undefined : extendedBus(bus) || (parseAddress(f.address) ?? 0) > MAX_STANDARD_ID;
}
export const idText = (bus: BusView) => `${idBits(bus)}-bit identifiers`;
export const idUnread = (bus: BusView) => unassessed(`Identifier length of ${bus.name} cannot be read.`);

export const canAddress: AddressRule = {
  ...numberAddress('frame ID', '0x18F', (bus) => (extendedBus(bus) ? 0x1fffffff : MAX_STANDARD_ID)),
  // The ID is the priority, so one that stood in for it until now must not go on overruling it.
  change: (_f, text) => { const address = text.trim() || undefined; return address ? { address, priority: undefined } : { address }; },
};

/**
 * Longest classic data frame, with the 3 bits of space after it.
 *
 * Bits open to stuffing, besides the data:
 *   11-bit: start 1, ID 11, RTR 1, IDE 1, r0 1, DLC 4, CRC 15 = 34
 *   29-bit: start 1, ID 11, SRR 1, IDE 1, ID 18, RTR 1, r1 and r0 2, DLC 4, CRC 15 = 54
 * Never stuffed: CRC delimiter 1, ACK 2, end of frame 7, space 3 = 13.
 * The first stuff bit can follow bit 5 and counts towards the next run, so another can follow every 4 bits.
 * This gives 55 + 10n and 80 + 10n bits for n bytes, as in Davis, Burns, Bril and Lukkien (2007), equation 1,
 * "Controller Area Network (CAN) schedulability analysis", doi 10.1007/s11241-007-9012-7.
 */
export function classicBits(bytes: number, extended: boolean): number {
  const stuffable = (extended ? 54 : 34) + 8 * bytes;
  return stuffable + 13 + Math.floor((stuffable - 1) / 4);
}

export const namesFd = (variant: string | undefined) => /\bFD\b/i.test(variant ?? '');

const variant: Reader<string> = {
  read: (t) => (!namesFd(t) && /2\.0|classic/i.test(t) ? 'classic' : undefined),
  hint: 'Enter Classic CAN 2.0. CAN FD is a protocol of its own, so add a CAN FD bus for it.', usual: 'classic',
};

export const can: CompleteEntry = {
  name: 'CAN',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    prefix: 'CAN-', bitRate: 500_000, loadLimitPct: 50, color: '#6cb0ff', fill: '#243a55', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '500 kbit/s', reader: speed('Enter a speed, for example 250 kbit/s.'), help: speedHelp('How many bits the bus sends in a second.') },
      { label: 'Identifier length', initial: '11-bit', reader: identifierLength, help: identifierHelp },
      { label: 'Variant', initial: 'Classic CAN 2.0', reader: variant,
        help: {
          text: 'Which kind of CAN this is. A CAN bus here is classic CAN, with up to 8 bytes in a frame. CAN FD is a protocol of its own: add a CAN FD bus for it.',
          affects: [...LOAD, 'code'],
          changes: 'With anything but classic CAN here, load and timing are not assessed, and the largest payload is not known, so generated code no longer leaves out a frame for being too large. Checks compares it with the variant of every connected port.',
        },
      },
      { label: 'Sample point', initial: '87.5%', help: samplePointHelp },
      { label: 'Termination', initial: '120 Ω, both ends', help: terminationHelp },
      { label: 'Load limit', initial: '50%', help: limitHelp },
    ],
  },
  kind: (bus) => (bus.bitRate ? `CAN, ${rateText(bus.bitRate)}` : 'CAN'),
  conflict: undefined,
  address: canAddress,
  payload: { limit: () => known({ bytes: CLASSIC_PAYLOAD_BYTES, why: 'Classic CAN' }), rests: ['Variant'], mayBeEmpty: true, dlc: true },
  wire: (bus, f) => {
    const extended = extendedFrame(bus, f);
    if (extended === undefined) return idUnread(bus);
    if (take(bus, 'Variant', variant) === undefined) return unassessed(`Variant of ${bus.name}, ${textOf(bus, 'Variant')}, is not classic CAN.`);
    return known(oneRate(bus, 'Frame', classicBits(f.payloadBytes ?? 0, extended)));
  },
  load: undefined,
  loadText: { row: sizeText, total: (bus, l) => `${kbit(l.bitsPerSecond)} of ${kbit(bus.bitRate!)} kbit/s, worst-case bit stuffing` },
  delay: { kind: 'priority', highest: (bus) => (extendedBus(bus) ? 0x1fffffff : MAX_STANDARD_ID) },
  assumption: (bus) => `Assumes ${idText(bus)} and the most stuff bits a frame can need.`,
  singleTransmitter: false,
  schedule: undefined,
  packing: { style: 'bits', note: 'Intel byte order; bit 0 is the least significant bit of byte 0.' },
  drawing: { layout: bitLayout },
  // A CAN FD controller can send classic frames too.
  ports: { accepts: (protocol) => protocol === 'CAN FD' },
};
