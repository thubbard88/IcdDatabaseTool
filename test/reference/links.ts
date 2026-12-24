/** Reference for the time of one transfer on the other buses, in bits or microseconds as each source states it. */

/** ARINC 429: 32 bits and at least four bit times of silence before the next word. */
export const ARINC429_BITS = 32 + 4;

/** IEEE 802.3: preamble and SFD 8, addresses and type 14, tag 4, payload padded to a 64 byte frame, FCS 4, gap 12. */
export function ethernetBits(payload: number, tagged = false): number {
  const frame = Math.max(64, 14 + (tagged ? 4 : 0) + payload + 4);
  return 8 * (8 + frame + 12);
}
/** IPv4 header without options and UDP header (RFC 791, RFC 768). */
export const UDP_IPV4_BYTES = 20 + 8;

/** Asynchronous serial: a start bit, the data, an optional parity bit and the stop bits for each character. */
export const serialBits = (bytes: number, data: number, parity: boolean, stop: number) =>
  bytes * (1 + data + (parity ? 1 : 0) + stop);

/** A frame of a static schedule that is queued at `queued`: when its slot ends, for a slot that starts at `offset` in every `every`. */
export const slotEnd = (queued: number, offset: number, every: number, slot: number) => offset + Math.ceil((queued - offset) / every) * every + slot;
