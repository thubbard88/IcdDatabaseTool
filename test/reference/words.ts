/** Reference for values in words: whole numbers as text of bits, so that no operator of the language is trusted. */

/** Two's complement of `width` bits, highest bit first. */
export function twosComplement(value: bigint, width: number): string {
  const all = 1n << BigInt(width);
  if (value < -(all / 2n) || value >= all / 2n) throw new RangeError(`${value} does not fit ${width} bits`);
  return ((value + all) % all).toString(2).padStart(width, '0');
}
export const fromTwosComplement = (bits: string) =>
  BigInt(`0b${bits}`) - (bits[0] === '1' ? 1n << BigInt(bits.length) : 0n);

/** ARINC 429 BNR: the sign is bit 29, bit 28 is half the range, and so on down to the lowest used bit. */
export const bnrResolution = (range: number, significantBits: number) => range / 2 ** significantBits;
