import type { Bus, Frame, Message, Project } from '../model/types';
import { isCanFd } from './encoding';
import { frameAddress, isExtended, MAX_STANDARD_ID, parseAddress } from './frames';
import { messageById, plural, publishersOf, realizationsOn } from './routing';

/** Shortest Ethernet frame, FCS included. Shorter ones are padded on the wire. */
export const ETHERNET_MIN_FRAME_BYTES = 64;

/** What the load figure takes for granted, by protocol. CAN depends on the bus: see loadAssumption. */
const LOAD_ASSUMPTIONS: Partial<Record<Bus['protocol'], string>> = {
  'ARINC 429': 'Assumes the minimum gap of 4 bit times between words.',
  Ethernet: 'Assumes untagged, unfragmented IPv4/UDP packets. Payloads under 18 bytes are padded to the 64-byte minimum frame.',
  'RS-422': 'Assumes one start bit, 8 data bits and one stop bit, with no gap between bytes.',
};

/** What the load and timing figures of one bus take for granted. */
export function loadAssumption(bus: Bus): string | undefined {
  if (bus.protocol !== 'CAN') return LOAD_ASSUMPTIONS[bus.protocol];
  const ids = `${isExtended(bus) ? '29' : '11'}-bit identifiers`;
  return isCanFd(bus)
    ? `CAN FD frames are not modelled. They are sized as classic CAN frames with ${ids}, all at one bit rate, so load and timing are estimates.`
    : `Assumes ${ids} and the most stuff bits a frame can need.`;
}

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

/** Bits one frame occupies on the wire, including protocol overhead. */
export function frameBits(bus: Bus, f: Frame): number {
  const n = f.payloadBytes ?? 0;
  switch (bus.protocol) {
    case 'CAN':
      // An ID too large for 11 bits is an error on an 11-bit bus, but it can only be sent as an extended frame.
      return canFrameBits(n, isExtended(bus) || (parseAddress(frameAddress(bus, f)) ?? 0) > MAX_STANDARD_ID);
    case 'ARINC 429':
      // 32-bit word plus the 4-bit minimum gap.
      return 36;
    case 'Ethernet':
      // Untagged, unfragmented IPv4/UDP. Ethernet 14, IPv4 20, UDP 8 and FCS 4 around the
      // payload, padded to the 64-byte minimum frame; then preamble 8 and inter-frame gap 12.
      return 8 * (8 + Math.max(ETHERNET_MIN_FRAME_BYTES, 14 + 20 + 8 + n + 4) + 12);
    case 'RS-422':
      // Start bit, 8 data bits, stop bit.
      return n * 10;
    default:
      return 0;
  }
}

export interface LoadRow {
  message: Message;
  publisher: string;
  rate: string;
  wire: string;
  bitsPerSecond: number;
  pct: number;
}

/** "its 50% load limit", or what the bus can carry when it has no lower limit. */
export const limitText = (bus: Pick<Bus, 'loadLimitPct'>, l: Pick<BusLoad, 'ceilingPct'>) =>
  (bus.loadLimitPct === l.ceilingPct ? `its ${l.ceilingPct}% load limit` : 'what the bus can carry');

export interface BusLoad {
  bitsPerSecond: number;
  pct: number;
  /** Above the load limit, or above what the bus can carry whatever the limit. */
  over: boolean;
  /** The limit it is held to: the bus's own, or 100% when that is higher or not set. */
  ceilingPct: number;
  /** "9.8%" */
  text: string;
  detail: string;
  basis: string;
  rows: LoadRow[];
}

const hz = (n: number) => `${n} Hz`;

export function busLoad(p: Project, bus: Bus): BusLoad {
  const rate = bus.bitRate ?? 0;
  const rows: LoadRow[] = [];
  let frames = 0;
  let wordsPerSecond = 0;
  for (const r of realizationsOn(p, bus.name)) {
    const message = messageById(p, r.messageId);
    if (!message) continue;
    if (!r.frames.length) continue;
    const bps = r.frames.reduce((sum, f) => sum + frameBits(bus, f) * Math.max(0, f.rateHz), 0);
    frames += r.frames.length;
    wordsPerSecond += r.frames.reduce((sum, f) => sum + f.rateHz, 0);
    const rates = r.frames.map((f) => f.rateHz);
    const lo = Math.min(...rates);
    const hi = Math.max(...rates);
    const first = r.frames[0];
    let wire = '';
    if (bus.protocol === 'ARINC 429') wire = `${plural(r.frames.length, 'label')}, 32 bits each`;
    else if (bus.protocol === 'Ethernet') wire = `${first.payloadBytes ?? 0}-byte payload, ${frameBits(bus, first) / 8} on wire`;
    else wire = `${plural(first.payloadBytes ?? 0, 'byte')}, ${frameBits(bus, first)} bits`;
    rows.push({
      message,
      publisher: publishersOf(p, message)[0] ?? 'None',
      rate: lo === hi ? hz(lo) : `${lo} to ${hi} Hz by label`,
      wire,
      bitsPerSecond: bps,
      pct: rate ? (bps / rate) * 100 : 0,
    });
  }
  const bitsPerSecond = rows.reduce((sum, r) => sum + r.bitsPerSecond, 0);
  const pct = rate ? (bitsPerSecond / rate) * 100 : 0;
  const publishers = new Set(rows.map((r) => r.publisher)).size;

  const ceilingPct = Math.min(bus.loadLimitPct ?? 100, 100);

  let detail = '';
  if (bus.protocol === 'CAN') detail = `${kbit(bitsPerSecond)} of ${kbit(rate)} kbit/s, ${isCanFd(bus) ? 'estimated as classic CAN' : 'worst-case bit stuffing'}`;
  else if (bus.protocol === 'ARINC 429') detail = `${wordsPerSecond} words/s × 36 bit times of ${kbit(rate)} kbit/s`;
  else if (bus.protocol === 'Ethernet') detail = `${kbit(bitsPerSecond)} kbit/s of ${rate / 1e6} Mbit/s, including headers and frame gap`;
  else if (bus.protocol === 'RS-422') detail = `of ${(rate / 10).toLocaleString('en-US').replace(/,/g, ' ')} bytes/s at 10 bit times per byte`;

  let basis = 'No messages';
  if (rows.length) {
    basis = bus.protocol === 'ARINC 429'
      ? `${plural(rows.length, 'message')}, ${plural(frames, 'label')}`
      : `${plural(rows.length, 'message')} from ${plural(publishers, 'publisher')}`;
  }

  return {
    bitsPerSecond, pct, rows, detail, basis, ceilingPct,
    over: pct > ceilingPct,
    text: pct === 0 ? '0%' : pct < 0.1 ? 'under 0.1%' : pct.toFixed(1) + '%',
  };
}

function kbit(bps: number): string {
  // Round on integers: 49 150 bit/s is 49.2, which toFixed gets wrong in floating point.
  const k = Math.round(bps / 100) / 10;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}
