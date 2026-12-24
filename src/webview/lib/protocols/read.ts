import type { Frame, Layout } from '../../model/types';
import { parseAddress } from '../frames';
import type { AddressRule, BusView } from './types';

/** Reading settings, and the parts several protocols share. */

export const setting = (bus: Pick<BusView, 'settings'>, label: string) => bus.settings.find(([l]) => l === label)?.[1] ?? '';

/** "5 ms", "50 µs", "50 us" as milliseconds. A number with no unit is not guessed at. */
export function parseMs(text: string): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|[µμu]s)\s*$/i.exec(text);
  const value = m ? Number(m[1]) * (/^ms$/i.test(m[2]) ? 1 : 1e-3) : NaN;
  return value > 0 ? value : undefined;
}

/** "500", "12.5": thousands of bits per second, rounded on integers because 49 150 bit/s is 49.2. */
export function kbit(bps: number): string {
  const k = Math.round(bps / 100) / 10;
  return Number.isInteger(k) ? String(k) : k.toFixed(1);
}

export const bytesText = (n: number) => `${n} ${n === 1 ? 'byte' : 'bytes'}`;
export const total = (parts: { bits: number }[]) => parts.reduce((n, p) => n + p.bits, 0);

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

/** An address that is a plain number up to a largest one. */
export function numberAddress(noun: string, placeholder: string, max: (bus: BusView) => number): AddressRule {
  const title = capital(noun);
  return {
    noun, title, placeholder,
    problem: (bus, text) => {
      const n = parseAddress(text);
      if (n === undefined) return `${title} ${text.trim()} is not a number. Use a form such as 0x18F or 399.`;
      return n > max(bus) ? `${title} ${text.trim()} is above the largest value, 0x${max(bus).toString(16).toUpperCase()}.` : undefined;
    },
    of: (f: Frame) => ({ text: f.address?.trim() || undefined, name: f.label }),
    clash: (a, b) => parseAddress(a) !== undefined && parseAddress(a) === parseAddress(b),
    code: parseAddress,
  };
}

/** One row per byte, bit 0 on the right. */
export const bitLayout = (bytes: number): Layout => ({
  unit: 'bit', total: bytes * 8, perRow: 8, major: 8, reversed: true, origin: 0, colLeft: 'bit 7', colRight: 'bit 0',
  tickNote: 'One row per byte, thin lines between bits.', fields: [],
});
