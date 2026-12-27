import type { Frame, Layout } from '../model/types';
import type { AddressRule, BusView, DelayRule, Reader, WirePart } from './types';

/**
 * Reading settings and addresses, and the parts several protocols share. It imports nothing but types, so that an
 * entry can be loaded before anything that asks the registry.
 *
 * A setting holds what somebody typed, of any length. So a pattern starts once for each row of digits or spaces, `(?<!\d)`, and
 * never has two ways to share out one row.
 */

// ---------------------------------------------------------------------------
// Settings

/**
 * Reads a speed as bits per second: "500 kbit/s", "High, 100 kbit/s",
 * "12.5 kbps", "1 Mbit/s", "100BASE-TX", "115200". Undefined when it cannot,
 * and for a number below zero, whose sign must not be passed over.
 */
export function parseBitRate(text: string): number | undefined {
  if (/(^|\s)[-−]\s*\d/.test(text)) return undefined;
  const base = /(?<!\d)(\d+)\s*(G)?BASE/i.exec(text);
  if (base) return Number(base[1]) * (base[2] ? 1e9 : 1e6);
  const m = /(\d+(?:\.\d+)?)\s*([kMG])?(?:\s*(?:bit\/s|bits\/s|bps|baud|b\/s))?/i.exec(text.replace(/(\d)[ ,](?=\d{3}\b)/g, '$1'));
  if (!m) return undefined;
  const scale = { k: 1e3, K: 1e3, M: 1e6, m: 1e6, G: 1e9, g: 1e9 }[m[2] ?? ''] ?? 1;
  const value = Number(m[1]) * scale;
  return value > 0 ? Math.round(value) : undefined;
}

/**
 * A number typed with no unit and too small to be meant as bits per second, such as "250" for 250 kbit/s. It is asked
 * back and never taken as it stands. What a file already holds is read as before: this is for what somebody types.
 */
export const lostUnit = (text: string): boolean => /^\s*\d+(\.\d+)?\s*$/.test(text) && Number(text) < 1000;
export const askUnit = (text: string) => `${text.trim()} has no unit. Type ${text.trim()} kbit/s, or ${text.trim()} bit/s.`;

/** "50%" or "50" → 50. Undefined unless it is above 0 and at most 100. */
export function parsePercent(text: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:%\s*)?$/.exec(text);
  const value = m ? Number(m[1]) : NaN;
  return value > 0 && value <= 100 ? value : undefined;
}

/** "5 ms", "50 µs", "50 us" as milliseconds. A number with no unit is not guessed at. */
export function parseMs(text: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|[µμu]s)\s*$/i.exec(text);
  const value = m ? Number(m[1]) * (/^ms$/i.test(m[2]) ? 1 : 1e-3) : NaN;
  return value > 0 ? value : undefined;
}

/** Whether a text goes over more than one line. */
export const hasLines = (text: string) => /[\n\r\u2028\u2029]/.test(text);
/** A number, alone or followed by one of the given units. */
export function quantity(text: string, unit: RegExp): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*([^]*)$/.exec(text.trim());
  if (m && hasLines(m[2])) return undefined;
  return m && (!m[2] || unit.test(m[2])) ? Number(m[1]) : undefined;
}
export const within = (n: number | undefined, ok: (n: number) => boolean) => (n !== undefined && ok(n) ? n : undefined);

export const textOf = (bus: Pick<BusView, 'settings'>, label: string) => bus.settings.find(([l]) => l === label)?.[1];
/** The value the calculations use, or undefined when the text cannot be read or nothing is set. */
export function take<T>(bus: Pick<BusView, 'settings'>, label: string, reader: Reader<T>): T | undefined {
  const text = textOf(bus, label);
  return text === undefined ? reader.usual : reader.read(text);
}
export const speed = (hint: string): Reader<number> => ({ read: parseBitRate, hint });

// ---------------------------------------------------------------------------
// Texts

/** "500 kbit/s" */
export function rateText(bps: number): string {
  if (bps >= 1e9) return `${bps / 1e9} Gbit/s`;
  if (bps >= 1e6) return `${bps / 1e6} Mbit/s`;
  return bps >= 1e3 ? `${bps / 1e3} kbit/s` : `${bps} bit/s`;
}

/** "500", "12.5": thousands of bits per second, rounded on integers because 49 150 bit/s is 49.2. */
export function kbit(bps: number): string {
  const k = Math.round(bps / 100) / 10;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}

export const bytesText = (n: number) => `${n} ${n === 1 ? 'byte' : 'bytes'}`;
/** "8 bytes, 135 bits" */
export const sizeText = ([first]: Frame[], bits: number | undefined) => bytesText(first.payloadBytes ?? 0) + (bits === undefined ? '' : `, ${bits} bits`);

// ---------------------------------------------------------------------------
// Addresses

/** Value of a C integer literal: 399, 0x18F, or 0206 in octal. Undefined when it is not one. */
export function parseAddress(text: string | undefined): number | undefined {
  const t = text?.trim() ?? '';
  if (/^0[xX][0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
  if (/^0[0-7]+$/.test(t)) return parseInt(t, 8);
  if (/^(0|[1-9][0-9]*)$/.test(t)) return Number(t);
  return undefined;
}

export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** An address that is a plain number up to a largest one. */
export function numberAddress(noun: string, placeholder: string, max: (bus: BusView) => number = () => 0xffffffff): AddressRule {
  const title = capital(noun);
  return {
    noun, title, placeholder,
    problem: (bus, text) => {
      const n = parseAddress(text);
      if (n === undefined) return `${title} ${text.trim()} is not a number. Use a form such as 0x18F or 399.`;
      return n > max(bus) ? `${title} ${text.trim()} is above the largest value, 0x${max(bus).toString(16).toUpperCase()}.` : undefined;
    },
    of: (f) => ({ text: f.address?.trim() || undefined, name: f.label }),
    clash: (a, b) => parseAddress(a) !== undefined && parseAddress(a) === parseAddress(b),
    normal: (text) => { const n = parseAddress(text); return n === undefined ? undefined : `0x${n.toString(16).toUpperCase()}`; },
  };
}

// ---------------------------------------------------------------------------
// Wire, delay and layout

/** A whole frame at the bit rate of the bus. */
export const oneRate = (bus: BusView, what: string, bits: number): WirePart[] => [{ what, bits, bitRate: bus.bitRate }];

export const orderNotRecorded = (noPriority: string): DelayRule => ({ kind: 'unknown', noPriority, reason: (bus) => `The order in which ${bus.name} sends its frames is not recorded.` });

/** Intel order: bit 0 is the least significant bit of the first byte. */
export const INTEL: Required<Pick<Layout, 'byteOrder' | 'bitNumbering'>> = { byteOrder: 'little', bitNumbering: 'lsb0' };

/** One row per byte, bit 0 on the right, in Intel order: a choice, which the note of a proposal states. */
export const bitLayout = (bytes: number): Layout => ({
  unit: 'bit', total: bytes * 8, perRow: 8, major: 8, reversed: true, origin: 0, ...INTEL, colLeft: 'bit 7', colRight: 'bit 0',
  tickNote: 'One row per byte, thin lines between bits.', fields: [],
});
