import { parseBitRate } from '../busEdit';
import { rateText } from '../ports';
import { canAddress, extendedFrame, idText, namesFd } from './can';
import { bitLayout, bytesText, setting, total } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type WirePart } from './types';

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

export const dataBitRate = (bus: Pick<BusView, 'settings'>) => parseBitRate(setting(bus, 'Data bit rate'));

const notIso = (text: string) => /non|not|bosch/i.test(text) || !/iso/i.test(text);

function unreadable(bus: BusView): string | undefined {
  const data = dataBitRate(bus);
  if (parseBitRate(setting(bus, 'Bit rate')) === undefined) return `Bit rate of ${bus.name} cannot be read.`;
  if (data === undefined) return `Data bit rate of ${bus.name} is not set.`;
  if (bus.bitRate && data < bus.bitRate) return `Data bit rate of ${bus.name} is below its bit rate.`;
  if (notIso(setting(bus, 'Frame format'))) return `Frame format of ${bus.name} is not ISO 11898-1, the only one modelled.`;
  return undefined;
}

export const canFd: CompleteEntry = {
  name: 'CAN FD',
  screen: 'buses',
  defaults: {
    prefix: 'CANFD-', bitRate: 500_000, loadLimitPct: 50, color: '#8fd6e8', fill: '#1f3a42', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '500 kbit/s', problem: (t) => (parseBitRate(t) === undefined ? 'Enter a speed, for example 500 kbit/s.' : undefined) },
      { label: 'Data bit rate', initial: '2 Mbit/s', problem: (t) => (parseBitRate(t) === undefined ? 'Enter the speed of the data part, for example 2 Mbit/s. Without bit rate switching it is the same as the bit rate.' : undefined) },
      { label: 'Identifier length', initial: '11-bit' },
      { label: 'Frame format', initial: 'ISO 11898-1', problem: (t) => (notIso(t) ? 'Only ISO 11898-1 frames are modelled, so load and timing would not be assessed.' : undefined) },
      { label: 'Sample point', initial: '80%' },
      { label: 'Data sample point', initial: '80%' },
      { label: 'Termination', initial: '120 Ω, both ends' },
      { label: 'Load limit', initial: '50%' },
    ],
  },
  kind: (bus) => {
    const data = dataBitRate(bus);
    return ['CAN FD', bus.bitRate && `${rateText(bus.bitRate)}${data ? `, data at ${rateText(data)}` : ''}`].filter(Boolean).join(', ');
  },
  unreadable,
  address: canAddress,
  payload: {
    limit: () => known({ bytes: FD_PAYLOAD_BYTES, why: 'CAN FD' }),
    sizes: { next: nextSize, what: 'a CAN FD length' },
    text: (n) => (n === undefined ? undefined : bytesText(n)),
  },
  wire: (bus, f) => {
    if (f.payloadBytes === undefined) return unassessed(`${f.id} has no payload size.`);
    // Fewer bytes than a legal length are sent as the next one, padded.
    const bytes = nextSize(f.payloadBytes);
    if (bytes === undefined || f.payloadBytes < 0) return unassessed(`${f.id} has ${f.payloadBytes} bytes, which CAN FD cannot carry.`);
    const { nominal, data } = fdBits(bytes, extendedFrame(bus, f));
    const parts: WirePart[] = [{ what: 'Arbitration and end of frame', bits: nominal, bitRate: bus.bitRate }, { what: 'Data and CRC', bits: data, bitRate: dataBitRate(bus) }];
    const ms = parts.every((p) => p.bitRate) ? parts.reduce((t, p) => t + (p.bits / p.bitRate!) * 1000, 0) : undefined;
    return known({ bits: total(parts), ms, parts });
  },
  load: undefined,
  loadText: {
    row: ([first], bits) => `${bytesText(first.payloadBytes ?? 0)}, ${bits} bits at two rates`,
    total: (bus, l) => `${Number(l.framesPerSecond.toFixed(1))} frames/s at ${rateText(bus.bitRate ?? 0)} and ${rateText(dataBitRate(bus) ?? 0)}, worst-case bit stuffing`,
  },
  delay: { kind: 'priority' },
  assumption: (bus) => known(`Assumes ISO CAN FD frames with ${idText(bus)}, the most stuff bits a frame can need, and every frame switching to the data bit rate.`),
  singleTransmitter: false,
  packing: () => known({ style: 'bits', capacityBits: FD_PAYLOAD_BYTES * 8, payloadFor: (n) => nextSize(Math.max(1, n)) }),
  drawing: { layout: bitLayout },
  ports: { accepts: (protocol, variant) => protocol === 'CAN' && namesFd(variant) },
};
