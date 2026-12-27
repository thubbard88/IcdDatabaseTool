import type { Layout } from '../../../core/model/types';
import { duplexHelp, limitHelp, LOAD, speedHelp } from './help';
import { kbit, numberAddress, oneRate, orderNotRecorded, quantity, rateText, speed, take, within } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type Reader } from './types';

/** Shortest frame, FCS included and VLAN tags left out. Shorter ones are padded on the wire. */
const MIN_FRAME_BYTES = 64;

/** The version of IP under UDP. Every word has to be known, since anything else, such as TCP, is framed differently. */
function readTransport(text: string): number | undefined {
  if (!/\budp\b/i.test(text) || !/^(?:udp|ip\s?v?[46]|over|on|unicast|multicast|broadcast|[\s,/])+$/i.test(text)) return undefined;
  const versions = new Set([...text.matchAll(/ip\s?v?([46])/gi)].map((m) => Number(m[1])));
  return versions.size === 1 ? [...versions][0] : undefined;
}
/** The number of tags. */
function readTags(text: string): number | undefined {
  const t = text.trim();
  if (/^(none|no|off|untagged|not used)$/i.test(t)) return 0;
  if (/^(802\.1ad|q-?in-?q|double[ -]tagged)$/i.test(t)) return 2;
  return /^(802\.1[qp]\b|tagged|vlan\s+(id\s+)?\d)(?:802\.1[qp]|tag(ged)?|vlan|id|priority|\d|[\s,;:=])*$/i.test(t) ? 1 : undefined;
}
/** An MTU has to hold more than the largest headers. */
const readMtu = (t: string) => within(quantity(t.replace(/(\d)[ ,](?=\d{3}\b)/g, '$1'), /^(bytes?|octets?|B)$/i), (n) => Number.isInteger(n) && n > 48);

const transport: Reader<number> = { read: readTransport, hint: 'Enter UDP over IPv4 or UDP over IPv6. Nothing else is modelled.', usual: 4 };
const vlan: Reader<number> = { read: readTags, hint: 'Enter None, 802.1Q for one tag, or 802.1ad for two.', usual: 0 };
const mtu: Reader<number> = { read: readMtu, hint: 'Enter a size in bytes, for example 1500.', usual: 1500 };

/** IP 20 or 40, and UDP 8. */
const headerBytes = (bus: BusView) => (take(bus, 'Transport', transport) === 6 ? 40 : 20) + 8;

/** In network order. */
const layout = (bytes: number): Layout => ({
  unit: 'byte', total: bytes, perRow: 8, major: 4, reversed: false, origin: 0, byteOrder: 'big', colLeft: 'byte +0', colRight: 'byte +7',
  tickNote: 'Eight bytes per row, thin lines between bytes, heavy lines every 4.', fields: [],
});

function assumption(bus: BusView): string {
  const tags = take(bus, 'VLAN', vlan);
  const ip = `IPv${take(bus, 'Transport', transport)}/UDP packets`;
  const what = tags ? `unfragmented ${ip}, each with ${tags === 1 ? 'a 4-byte VLAN tag' : 'two 4-byte VLAN tags'}` : `untagged, unfragmented ${ip}`;
  const spare = MIN_FRAME_BYTES - 14 - 4 - headerBytes(bus);
  return `Assumes ${what}.${spare > 0 ? ` Payloads under ${spare} bytes are padded to the 64-byte minimum frame${tags ? ', before tagging' : ''}.` : ''}`;
}

export const ethernet: CompleteEntry = {
  name: 'Ethernet',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    prefix: 'ETH-', bitRate: 100_000_000, loadLimitPct: 30, color: '#7dd3a8', fill: '#23382d', rateLabel: 'Speed',
    settings: [
      { label: 'Speed', initial: '100BASE-TX', reader: speed('Enter a speed, for example 100 Mbit/s.'), help: speedHelp('How many bits the link sends in a second. 100BASE-TX is 100 Mbit/s.') },
      { label: 'Duplex', initial: 'Full', help: duplexHelp },
      { label: 'Transport', initial: 'UDP over IPv4', reader: transport,
        help: {
          text: 'The headers around every payload: UDP over IPv4 or over IPv6.',
          affects: [...LOAD, 'code'],
          changes: 'Load and timing, because IPv6 headers are 20 bytes longer. It also changes the largest payload that fits. A frame that does not fit is an error, and is left out of generated code.',
        },
      },
      { label: 'VLAN', initial: 'None', reader: vlan,
        help: {
          text: 'Tags that keep the traffic of several networks apart on one cable.',
          affects: LOAD,
          changes: 'Load and timing. Each tag adds 4 bytes to every frame.',
        },
      },
      { label: 'MTU', initial: '1500 bytes', reader: mtu,
        help: {
          text: 'The largest packet the network carries, IP and UDP headers included.',
          affects: ['checks', 'code'],
          changes: 'The largest payload allowed. A frame above it is an error, and is left out of generated code. Load and timing do not change.',
        },
      },
      { label: 'Load limit', initial: '30%', help: limitHelp },
    ],
  },
  kind: (bus) => (bus.bitRate ? `Ethernet, ${rateText(bus.bitRate)}` : 'Ethernet'),
  conflict: undefined,
  address: numberAddress('message ID', '0x0001'),
  payload: {
    // The MTU covers the packet only, so a VLAN tag takes nothing from it.
    limit: (bus) => { const most = take(bus, 'MTU', mtu)!; return known({ bytes: most - headerBytes(bus), why: `one UDP datagram at an MTU of ${most}` }); },
    rests: ['Transport', 'MTU'],
  },
  framing: true,
  wire: (bus, f) => {
    const tags = take(bus, 'VLAN', vlan);
    if (tags === undefined || take(bus, 'Transport', transport) === undefined) return unassessed(`${tags === undefined ? 'VLAN' : 'Transport'} of ${bus.name} cannot be read.`);
    // Unfragmented UDP. Ethernet 14 and FCS 4 around the packet, padded to the minimum frame; then
    // preamble 8 and inter-frame gap 12. A tag added on the way comes on top of the padding, so it always counts.
    const bytes = 8 + Math.max(MIN_FRAME_BYTES, 14 + headerBytes(bus) + (f.payloadBytes ?? 0) + 4) + 4 * tags + 12;
    return known(oneRate(bus, 'Frame, preamble and gap', 8 * bytes));
  },
  load: undefined,
  loadText: {
    row: ([first], bits) => `${first.payloadBytes ?? 0}-byte payload${bits === undefined ? '' : `, ${bits / 8} on wire`}`,
    total: (bus, l) => `${kbit(l.bitsPerSecond)} kbit/s of ${bus.bitRate! / 1e6} Mbit/s, including headers and frame gap`,
  },
  delay: orderNotRecorded('Ethernet has no priority between frames unless switches are set up for it (VLAN priority, 0 to 7, highest first). That is not modelled here, so there is no priority to set.'),
  assumption,
  singleTransmitter: false,
  schedule: undefined,
  packing: { style: 'bytes' },
  drawing: { layout },
  ports: {},
};
