import type { Layout } from '../../model/types';
import { parseBitRate } from '../busEdit';
import { rateText } from '../ports';
import { bytesText, kbit, numberAddress, setting } from './read';
import { known, type BusView, type CompleteEntry } from './types';

/** Shortest frame, FCS included. Shorter ones are padded. */
const MIN_FRAME_BYTES = 64;
/** IPv4 20 and UDP 8, which share the MTU with the payload. */
const IP_UDP_BYTES = 28;

const mtu = (bus: BusView) => Number(/\d+/.exec(setting(bus, 'MTU').replace(/[ ,]/g, ''))?.[0] ?? 1500);

const layout = (bytes: number): Layout => ({
  unit: 'byte', total: bytes, perRow: 8, major: 4, reversed: false, origin: 0, colLeft: 'byte +0', colRight: 'byte +7',
  tickNote: 'Eight bytes per row, thin lines between bytes, heavy lines every 4.', fields: [],
});

export const ethernet: CompleteEntry = {
  name: 'Ethernet',
  screen: 'buses',
  defaults: {
    prefix: 'ETH-', bitRate: 100_000_000, loadLimitPct: 30, color: '#7dd3a8', fill: '#23382d', rateLabel: 'Speed',
    settings: [
      { label: 'Speed', initial: '100BASE-TX', problem: (t) => (parseBitRate(t) === undefined ? 'Enter a speed, for example 250 kbit/s.' : undefined) },
      { label: 'Duplex', initial: 'Full' },
      { label: 'Transport', initial: 'UDP over IPv4' },
      { label: 'VLAN', initial: 'None' },
      { label: 'MTU', initial: '1500 bytes' },
      { label: 'Load limit', initial: '30%' },
    ],
  },
  kind: (bus) => (bus.bitRate ? `Ethernet, ${rateText(bus.bitRate)}` : 'Ethernet'),
  unreadable: () => undefined,
  address: numberAddress('message ID', '0x0001', () => 0xffffffff),
  payload: {
    limit: (bus) => known({ bytes: mtu(bus) - IP_UDP_BYTES, why: `one UDP datagram at an MTU of ${mtu(bus)}` }),
    text: (n) => (n === undefined ? undefined : bytesText(n)),
  },
  wire: (bus, f) => {
    // Ethernet 14, IP and UDP 28 and FCS 4 around the payload, padded; then preamble 8 and inter-frame gap 12.
    const bits = 8 * (8 + Math.max(MIN_FRAME_BYTES, 14 + IP_UDP_BYTES + (f.payloadBytes ?? 0) + 4) + 12);
    return known({ bits, ms: bus.bitRate && (bits / bus.bitRate) * 1000, parts: [{ what: 'Frame, preamble and gap', bits, bitRate: bus.bitRate }] });
  },
  load: undefined,
  loadText: {
    row: ([first], bits) => `${first.payloadBytes ?? 0}-byte payload, ${bits / 8} on wire`,
    total: (bus, l) => `${kbit(l.bitsPerSecond)} kbit/s of ${(bus.bitRate ?? 0) / 1e6} Mbit/s, including headers and frame gap`,
  },
  delay: { kind: 'unknown', reason: (bus) => `The order in which ${bus.name} sends its frames is not recorded.` },
  assumption: () => known('Assumes untagged, unfragmented IPv4/UDP packets. Payloads under 18 bytes are padded to the 64-byte minimum frame.'),
  singleTransmitter: false,
  packing: (bus) => {
    const most = mtu(bus) - IP_UDP_BYTES;
    return known({ style: 'bytes', capacityBits: most * 8, payloadFor: (n) => (n <= most ? Math.max(1, n) : undefined) });
  },
  drawing: { layout },
  ports: {},
};
