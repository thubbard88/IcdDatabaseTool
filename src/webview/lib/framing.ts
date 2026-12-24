import type { Bus } from '../model/types';
import { isExtended, MAX_STANDARD_ID } from './frames';
import { list } from './routing';

/**
 * What each protocol puts around a payload, read from the settings of the bus.
 * The one place that knows it: load, timing, payload limits, the assumption
 * text and auto-assign all take it from here.
 *
 * A setting that is not listed on the bus has its usual value. One that is
 * there and cannot be read makes the framing unknown: it is never replaced by
 * a guess or by the last value that could be read.
 */

type Framed = Exclude<Bus['protocol'], 'Discrete' | 'Analog'>;

export const CLASSIC_CAN_BYTES = 8;
export const A429_WORD_BYTES = 4;
/** ARINC 429 speeds by name. */
export const A429_RATES: Record<string, number> = { high: 100_000, low: 12_500 };
/** Shortest Ethernet frame, FCS included and VLAN tags left out. Shorter ones are padded on the wire. */
const ETHERNET_MIN_FRAME_BYTES = 64;

/** The setting that holds the speed. */
export const RATE_LABEL: Record<Framed, string> = { CAN: 'Bit rate', 'ARINC 429': 'Speed', Ethernet: 'Speed', 'RS-422': 'Baud rate' };

/**
 * Reads a speed as bits per second: "500 kbit/s", "High, 100 kbit/s",
 * "12.5 kbps", "1 Mbit/s", "100BASE-TX", "115200". Undefined when it cannot.
 */
export function parseBitRate(text: string): number | undefined {
  const base = /(\d+)\s*(G)?BASE/i.exec(text);
  if (base) return Number(base[1]) * (base[2] ? 1e9 : 1e6);
  const m = /(\d+(?:\.\d+)?)\s*([kMG])?(?:\s*(?:bit\/s|bits\/s|bps|baud|b\/s))?/i.exec(text.replace(/(\d)[ ,](?=\d{3}\b)/g, '$1'));
  if (!m) return undefined;
  const scale = { k: 1e3, K: 1e3, M: 1e6, m: 1e6, G: 1e9, g: 1e9 }[m[2] ?? ''] ?? 1;
  const value = Number(m[1]) * scale;
  return value > 0 ? Math.round(value) : undefined;
}

/** Below this an ARINC 429 bus is low speed. */
export const isLowSpeed = (bitRate: number) => bitRate < 50_000;

/** "Low", "High, 100 kbit/s", "12.5 kbit/s". Undefined when the name and the number disagree, or the number has lost its unit. */
function parseA429Speed(text: string): number | undefined {
  const low = /\blow\b/i.test(text);
  const high = /\bhigh\b/i.test(text);
  if (low && high) return undefined;
  if (!/\d/.test(text)) return low ? A429_RATES.low : high ? A429_RATES.high : undefined;
  const rate = parseBitRate(text);
  if (rate === undefined || rate < 10_000) return undefined;
  return (low || high) && isLowSpeed(rate) !== low ? undefined : rate;
}

/** A number, alone or followed by one of the given units. */
function quantity(text: string, unit: RegExp): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*(.*)$/.exec(text.trim());
  return m && (!m[2] || unit.test(m[2])) ? Number(m[1]) : undefined;
}
const within = (n: number | undefined, ok: (n: number) => boolean) => (n !== undefined && ok(n) ? n : undefined);

interface Reader {
  read: (text: string) => number | undefined;
  /** What to type instead. */
  hint: string;
  /** Used when the bus does not list the setting. The speed has none: it is stored as a number. */
  usual?: number;
}

const speed = (read: Reader['read'], hint: string): Reader => ({ read, hint });

/** Every setting that the length or the speed of a frame rests on, as a number. */
const READERS: Record<Framed, Record<string, Reader>> = {
  CAN: {
    'Bit rate': speed(parseBitRate, 'Enter a speed, for example 250 kbit/s.'),
    // The number of bits.
    'Identifier length': { read: (t) => (/(^|\D)29(\D|$)/.test(t) ? 29 : /(^|\D)11(\D|$)/.test(t) ? 11 : undefined), hint: 'Enter 11-bit or 29-bit.', usual: 11 },
    // 1 for FD, 0 for classic.
    Variant: { read: (t) => (/\bFD\b/i.test(t) ? 1 : /2\.0|classic/i.test(t) ? 0 : undefined), hint: 'Enter Classic CAN 2.0 or CAN FD.', usual: 0 },
  },
  'ARINC 429': {
    Speed: speed(parseA429Speed, 'Enter a speed: High, Low, or a rate such as 100 kbit/s.'),
    'Minimum word gap': { read: (t) => within(quantity(t, /^bits?(\s+times?)?$/i), (n) => n >= 4), hint: 'Enter the gap in bit times, 4 or more.', usual: 4 },
  },
  Ethernet: {
    Speed: speed(parseBitRate, 'Enter a speed, for example 100 Mbit/s.'),
    // The IP version.
    Transport: { read: readTransport, hint: 'Enter UDP over IPv4 or UDP over IPv6. Nothing else is modelled.', usual: 4 },
    // The number of tags.
    VLAN: { read: readTags, hint: 'Enter None, 802.1Q for one tag, or 802.1ad for two.', usual: 0 },
    // An MTU has to hold more than the largest headers.
    MTU: { read: (t) => within(quantity(t.replace(/(\d)[ ,](?=\d{3}\b)/g, '$1'), /^(bytes?|octets?|B)$/i), (n) => Number.isInteger(n) && n > 48), hint: 'Enter a size in bytes, for example 1500.', usual: 1500 },
  },
  'RS-422': {
    'Baud rate': speed(parseBitRate, 'Enter a speed, for example 115200.'),
    'Data bits': { read: (t) => within(quantity(t, /^(data\s+)?bits?$/i), (n) => Number.isInteger(n) && n >= 5 && n <= 9), hint: 'Enter a number from 5 to 9.', usual: 8 },
    // The number of parity bits.
    Parity: { read: (t) => (/^\s*(none|no|n|off)\s*$/i.test(t) ? 0 : /^\s*(even|odd|mark|space|[eoms])\s*$/i.test(t) ? 1 : undefined), hint: 'Enter None, Even, Odd, Mark or Space.', usual: 0 },
    'Stop bits': { read: (t) => within(quantity(t, /^(stop\s+)?bits?$/i), (n) => [1, 1.5, 2].includes(n)), hint: 'Enter 1, 1.5 or 2.', usual: 1 },
  },
};

/** The version of IP under UDP. Every word has to be known, since anything else, such as TCP, is framed differently. */
function readTransport(text: string): number | undefined {
  if (!/\budp\b/i.test(text) || !/^(?:udp|ip\s?v?[46]|over|on|unicast|multicast|broadcast|[\s,/])+$/i.test(text)) return undefined;
  const versions = new Set([...text.matchAll(/ip\s?v?([46])/gi)].map((m) => Number(m[1])));
  return versions.size === 1 ? [...versions][0] : undefined;
}

function readTags(text: string): number | undefined {
  const t = text.trim();
  if (/^(none|no|off|untagged|not used)$/i.test(t)) return 0;
  if (/^(802\.1ad|q-?in-?q|double[ -]tagged)$/i.test(t)) return 2;
  return /^(802\.1[qp]\b|tagged|vlan\s+(id\s+)?\d)(?:802\.1[qp]|tag(ged)?|vlan|id|priority|\d|[\s,;:=])*$/i.test(t) ? 1 : undefined;
}

/** Buses that carry frames, and so have a speed and a load. Discrete and analog links do not: a missing bit rate there is not a gap. */
export const carriesFrames = (bus: Bus): bus is Bus & { protocol: Framed } => bus.protocol !== 'Discrete' && bus.protocol !== 'Analog';
const textOf = (bus: Bus, label: string) => bus.settings.find(([k]) => k === label)?.[1];

/** The value the calculations use, or undefined when the text cannot be read. */
function value(bus: Bus, label: string): number | undefined {
  const reader = carriesFrames(bus) ? READERS[bus.protocol][label] : undefined;
  const text = textOf(bus, label);
  return text === undefined ? reader?.usual : reader?.read(text);
}

/** Reads the text of the speed setting of a protocol. */
export const readRate = (protocol: Framed, text: string) => READERS[protocol][RATE_LABEL[protocol]].read(text);

/** An ARINC 429 bus stored at one speed and described as the other, as older versions did with "Low". */
const mislabelled = (bus: Bus) => {
  const named = bus.protocol === 'ARINC 429' ? parseA429Speed(textOf(bus, 'Speed') ?? '') : undefined;
  return named !== undefined && !!bus.bitRate && isLowSpeed(named) !== isLowSpeed(bus.bitRate);
};

/** What is wrong with a setting the calculations read, and what to type instead. */
export function framingProblem(bus: Bus, label: string, text: string): string | undefined {
  const reader = carriesFrames(bus) ? READERS[bus.protocol][label] : undefined;
  if (!reader) return undefined;
  if (reader.read(text) === undefined) return reader.hint;
  return label === 'Speed' && text === textOf(bus, label) && mislabelled(bus) ? 'This does not match the rate stored for the bus. Type the speed again.' : undefined;
}

/** Settings the calculations need and cannot read. */
function unread(bus: Bus): string[] {
  if (!carriesFrames(bus)) return [];
  const readers = READERS[bus.protocol];
  return bus.settings.filter(([label, text]) => label in readers && readers[label].read(text) === undefined).map(([label]) => label);
}

/** Why load and timing cannot be worked out for a bus, or undefined when they can. Reads on as "..., so its load is not judged". */
export function notAssessed(bus: Bus): string | undefined {
  if (!carriesFrames(bus)) return `${bus.name} carries no frames`;
  const labels = unread(bus);
  if (labels.length) return `${list(labels)} of ${bus.name} cannot be read`;
  if (!bus.bitRate) return `${bus.name} has no bit rate`;
  return mislabelled(bus) ? `Speed of ${bus.name} does not match its stored rate` : undefined;
}

export const isCanFd = (bus: Bus) => bus.protocol === 'CAN' && value(bus, 'Variant') === 1;

/**
 * Longest classic CAN data frame, with the 3 bits of space after it.
 *
 * Bits open to stuffing, besides the data:
 *   11-bit: start 1, ID 11, RTR 1, IDE 1, r0 1, DLC 4, CRC 15 = 34
 *   29-bit: start 1, ID 11, SRR 1, IDE 1, ID 18, RTR 1, r1 and r0 2, DLC 4, CRC 15 = 54
 * Never stuffed: CRC delimiter 1, ACK 2, end of frame 7, space 3 = 13.
 * The first stuff bit can follow bit 5. It counts towards the next run, so
 * another can follow every 4 bits: floor((stuffable - 1) / 4) in all.
 * This gives 55 + 10n and 80 + 10n bits for n bytes, as in Davis et al. (2007).
 */
function canFrameBits(payloadBytes: number, extended: boolean): number {
  const stuffable = (extended ? 54 : 34) + 8 * payloadBytes;
  return stuffable + 13 + Math.floor((stuffable - 1) / 4);
}

/** IP and UDP headers. */
const ipUdpBytes = (bus: Bus) => { const v = value(bus, 'Transport'); return v === undefined ? undefined : (v === 6 ? 40 : 20) + 8; };

/** Bit times of one ARINC 429 word with its gap, or of one byte on a serial link. */
export function unitBits(bus: Bus): number | undefined {
  const read = (label: string) => value(bus, label) ?? NaN;
  const bits = bus.protocol === 'ARINC 429' ? 8 * A429_WORD_BYTES + read('Minimum word gap')
    : bus.protocol === 'RS-422' ? 1 + read('Data bits') + read('Parity') + read('Stop bits') : NaN;
  return Number.isNaN(bits) ? undefined : bits;
}

/** Bits a payload occupies on the wire with everything around it. NaN when a setting it rests on cannot be read. */
export function wireBits(bus: Bus, payloadBytes: number, address?: number): number {
  switch (bus.protocol) {
    case 'CAN':
      if (value(bus, 'Identifier length') === undefined || value(bus, 'Variant') === undefined) return NaN;
      // An ID too large for 11 bits is an error on an 11-bit bus, but it can only be sent as an extended frame.
      return canFrameBits(payloadBytes, isExtended(bus) || (address ?? 0) > MAX_STANDARD_ID);
    case 'ARINC 429':
      return unitBits(bus) ?? NaN;
    case 'Ethernet':
      // Unfragmented UDP. Ethernet 14 and FCS 4 around the packet, padded to the minimum frame; then
      // preamble 8 and inter-frame gap 12. A tag added on the way comes on top of the padding, so it always counts.
      return 8 * (8 + Math.max(ETHERNET_MIN_FRAME_BYTES, 14 + (ipUdpBytes(bus) ?? NaN) + payloadBytes + 4) + 4 * (value(bus, 'VLAN') ?? NaN) + 12);
    case 'RS-422':
      return payloadBytes * (unitBits(bus) ?? NaN);
    default:
      return 0;
  }
}

/** Largest payload of one frame. Undefined when the protocol sets none, or a setting it rests on cannot be read. */
export function payloadLimit(bus: Bus): { bytes: number; why: string } | undefined {
  if (limitUnread(bus).length) return undefined;
  if (bus.protocol === 'CAN') return isCanFd(bus) ? { bytes: 64, why: 'CAN FD' } : { bytes: CLASSIC_CAN_BYTES, why: 'Classic CAN' };
  if (bus.protocol === 'ARINC 429') return { bytes: A429_WORD_BYTES, why: 'one ARINC 429 word' };
  if (bus.protocol === 'Ethernet') {
    // The MTU covers the packet only, so a VLAN tag takes nothing from it.
    const mtu = value(bus, 'MTU')!;
    return { bytes: mtu - ipUdpBytes(bus)!, why: `one UDP datagram at an MTU of ${mtu}` };
  }
  return undefined;
}

/** Settings of this bus that its payload limit rests on and that cannot be read. */
export const limitUnread = (bus: Bus) => unread(bus).filter((k) => ['Transport', 'MTU', 'Variant'].includes(k));

/** What the load and timing figures of one bus take for granted. Undefined when there are none. */
export function loadAssumption(bus: Bus): string | undefined {
  if (unread(bus).length || mislabelled(bus)) return undefined;
  switch (bus.protocol) {
    case 'CAN': {
      const ids = `${value(bus, 'Identifier length')}-bit identifiers`;
      return isCanFd(bus)
        ? `CAN FD frames are not modelled. They are sized as classic CAN frames with ${ids}, all at one bit rate, so load and timing are estimates.`
        : `Assumes ${ids} and the most stuff bits a frame can need.`;
    }
    case 'ARINC 429':
      return `Assumes the minimum gap of ${value(bus, 'Minimum word gap')} bit times between words.`;
    case 'Ethernet': {
      const tags = value(bus, 'VLAN')!;
      const ip = `IPv${value(bus, 'Transport')}/UDP packets`;
      const what = tags ? `unfragmented ${ip}, each with ${tags === 1 ? 'a 4-byte VLAN tag' : 'two 4-byte VLAN tags'}` : `untagged, unfragmented ${ip}`;
      const spare = ETHERNET_MIN_FRAME_BYTES - 14 - 4 - ipUdpBytes(bus)!;
      return `Assumes ${what}.${spare > 0 ? ` Payloads under ${spare} bytes are padded to the 64-byte minimum frame${tags ? ', before tagging' : ''}.` : ''}`;
    }
    case 'RS-422': {
      const stop = value(bus, 'Stop bits');
      const parity = value(bus, 'Parity') ? ', one parity bit' : '';
      return `Assumes one start bit, ${value(bus, 'Data bits')} data bits${parity} and ${stop === 1 ? 'one stop bit' : `${stop} stop bits`}, with no gap between bytes.`;
    }
    default:
      return undefined;
  }
}
