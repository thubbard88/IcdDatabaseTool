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

/** MIL-STD-1553B: 20 bit words at 1 Mbit/s; a remote terminal answers within 12 us; at least 4 us between messages. */
export const MIL1553 = { word: 20, answer: 12, gap: 4 };
/** Bus controller to terminal, or back: command, data and status, one answer time and the gap. */
export const mil1553Transfer = (words: number) => (1 + words + 1) * MIL1553.word + MIL1553.answer + MIL1553.gap;
/** Terminal to terminal: two commands, two answer times, two status words. */
export const mil1553Between = (words: number) => (2 + words + 2) * MIL1553.word + 2 * MIL1553.answer + MIL1553.gap;
