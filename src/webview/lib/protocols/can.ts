import type { Frame } from '../../model/types';
import { parseBitRate } from '../busEdit';
import { MAX_STANDARD_ID, parseAddress } from '../frames';
import { rateText } from '../ports';
import { bitLayout, bytesText, kbit, numberAddress, setting } from './read';
import { known, type BusView, type CompleteEntry } from './types';

export const CLASSIC_PAYLOAD_BYTES = 8;

/** Whether a bus, or one frame on it, uses 29-bit identifiers. An ID too large for 11 bits can only be sent as one. */
export const extendedBus = (bus: Pick<BusView, 'settings'>) => /29/.test(setting(bus, 'Identifier length'));
export const extendedFrame = (bus: BusView, f: Frame) => extendedBus(bus) || (parseAddress(f.address) ?? 0) > MAX_STANDARD_ID;
export const idText = (bus: BusView) => `${extendedBus(bus) ? '29' : '11'}-bit identifiers`;

export const canAddress = numberAddress('frame ID', '0x18F', (bus) => (extendedBus(bus) ? 0x1fffffff : MAX_STANDARD_ID));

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

export const can: CompleteEntry = {
  name: 'CAN',
  screen: 'buses',
  defaults: {
    prefix: 'CAN-', bitRate: 500_000, loadLimitPct: 50, color: '#6cb0ff', fill: '#243a55', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '500 kbit/s', problem: (t) => (parseBitRate(t) === undefined ? 'Enter a speed, for example 250 kbit/s.' : undefined) },
      { label: 'Identifier length', initial: '11-bit' },
      { label: 'Variant', initial: 'Classic CAN 2.0' },
      { label: 'Sample point', initial: '87.5%' },
      { label: 'Termination', initial: '120 Ω, both ends' },
      { label: 'Load limit', initial: '50%' },
    ],
  },
  kind: (bus) => (bus.bitRate ? `CAN, ${rateText(bus.bitRate)}` : 'CAN'),
  // Buses saved before CAN FD had an entry are moved to it by migrateCanFd. This catches one typed in since.
  unreadable: (bus) => (namesFd(setting(bus, 'Variant')) ? `Variant of ${bus.name} says CAN FD, which is a protocol of its own.` : undefined),
  address: canAddress,
  payload: {
    limit: () => known({ bytes: CLASSIC_PAYLOAD_BYTES, why: 'Classic CAN' }),
    text: (n) => (n === undefined ? undefined : `DLC ${n}`),
  },
  wire: (bus, f) => {
    const bits = classicBits(f.payloadBytes ?? 0, extendedFrame(bus, f));
    return known({ bits, ms: bus.bitRate && (bits / bus.bitRate) * 1000, parts: [{ what: 'Frame', bits, bitRate: bus.bitRate }] });
  },
  load: undefined,
  loadText: {
    row: ([first], bits) => `${bytesText(first.payloadBytes ?? 0)}, ${bits} bits`,
    total: (bus, l) => `${kbit(l.bitsPerSecond)} of ${kbit(bus.bitRate ?? 0)} kbit/s, worst-case bit stuffing`,
  },
  delay: { kind: 'priority' },
  assumption: (bus) => known(`Assumes ${idText(bus)} and the most stuff bits a frame can need.`),
  singleTransmitter: false,
  packing: () => known({ style: 'bits', capacityBits: CLASSIC_PAYLOAD_BYTES * 8, payloadFor: (n) => (n <= CLASSIC_PAYLOAD_BYTES ? Math.max(1, n) : undefined) }),
  drawing: { layout: bitLayout },
  // A CAN FD controller can send classic frames too.
  ports: { accepts: (protocol) => protocol === 'CAN FD' },
};
