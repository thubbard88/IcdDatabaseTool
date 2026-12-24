/**
 * Reference for CAN and CAN FD, written from the published sources in docs/analysis.md before the
 * code under src/ was read. It imports nothing from src/, and is never changed to fit it.
 * All times are whole numbers of one unit that the caller chooses, so that nothing is rounded.
 */

export interface RefFrame {
  bytes: number;
  extended: boolean;
}

/** Bits between SOF and the last CRC bit without stuff bits and data: 34 or 54 (Davis 2007, g). */
const stuffed = (extended: boolean) => (extended ? 54 : 34);
/** CRC delimiter, two acknowledge bits, seven end-of-frame bits, three bits between frames. */
const TAIL = 13;

/** Longest classic frame with the three bits after it. A stuff bit is itself the first of the next run of five. */
export function classicBits({ bytes, extended }: RefFrame): number {
  const open = stuffed(extended) + 8 * bytes;
  return open + TAIL + Math.floor((open - 1) / 4);
}

const FD_SIZES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
export const fdSize = (bytes: number) => FD_SIZES.find((size) => size >= bytes)!;

/**
 * Longest FD frame, as bits at the arbitration rate and bits at the data rate (ISO 11898-1:2015).
 * The BRS bit and the CRC delimiter are each half in one phase; together they are one bit of each.
 */
export function fdBits({ bytes, extended }: RefFrame): { slow: number; fast: number } {
  const size = fdSize(bytes);
  const before = extended ? 36 : 17; // SOF up to and with BRS
  const after = 5 + 8 * size; // ESI, DLC, data
  const crc = 4 + (size <= 16 ? 17 : 21); // stuff count and CRC
  const fixed = Math.ceil(crc / 4);
  const stuffBefore = Math.floor((before - 2) / 4);
  const run = before - 1 - 4 * stuffBefore;
  const stuffAfter = Math.floor((run + after - 1) / 4);
  return { slow: before + stuffBefore + TAIL, fast: after + stuffAfter + crc + fixed + 1 };
}

/** A real classic frame, bit by bit, with its CRC and its stuff bits: what a bound may never be below. */
export function frameOnTheWire(id: number, extended: boolean, data: number[]): number[] {
  const bits: number[] = [];
  const put = (value: number, count: number) => {
    for (let bit = count - 1; bit >= 0; bit--) bits.push(Math.floor(value / 2 ** bit) % 2);
  };
  put(0, 1);
  if (extended) {
    put(Math.floor(id / 2 ** 18), 11);
    put(0b11, 2); // SRR, IDE
    put(id % 2 ** 18, 18);
    put(0, 3); // RTR, r1, r0
  } else {
    put(id, 11);
    put(0, 3); // RTR, IDE, r0
  }
  put(data.length, 4);
  for (const byte of data) put(byte, 8);
  let crc = 0;
  for (const bit of bits) {
    const next = bit ^ ((crc >> 14) & 1);
    crc = (crc << 1) & 0x7fff;
    if (next) crc ^= 0x4599;
  }
  put(crc, 15);
  const wire: number[] = [];
  let run = 0;
  let last = -1;
  for (const bit of bits) {
    wire.push(bit);
    run = bit === last ? run + 1 : 1;
    last = bit;
    if (run === 5) {
      wire.push(1 - bit);
      last = 1 - bit;
      run = 1;
    }
  }
  return [...wire, ...Array<number>(TAIL).fill(1)];
}

export interface RefMessage {
  /** Smaller wins the arbitration. Every message has its own. */
  priority: number;
  period: number;
  jitter: number;
  /** Longest time on the bus. */
  time: number;
}

export interface RefErrors {
  /** Longest error signalling and recovery: 31 bits. */
  recovery: number;
  /** Errors that can fall into an interval of this length. */
  count(interval: number): number;
}

/**
 * Worst response time from the event that asks for the message to the end of its frame
 * (Davis, Burns, Bril, Lukkien 2007): every instance in the busy period, not only the first.
 * Null where the busy period does not end.
 */
export function worstResponse(all: RefMessage[], one: RefMessage, bit: number, errors?: RefErrors): number | null {
  const higher = all.filter((other) => other.priority < one.priority);
  const same = [...higher, one];
  const blocking = Math.max(0, ...all.filter((other) => other.priority > one.priority).map((other) => other.time));
  const resend = Math.max(...same.map((other) => other.time));
  const lost = (interval: number) => (errors ? errors.count(interval) * (errors.recovery + resend) : 0);
  const limit = 1e5 * Math.max(...all.map((other) => other.period + other.jitter));
  const settle = (start: number, next: (value: number) => number): number | null => {
    for (let value = start; value <= limit; ) {
      const then = next(value);
      if (then === value) return value;
      value = then;
    }
    return null;
  };
  if (same.reduce((sum, other) => sum + other.time / other.period, 0) > 1) return null;
  const busy = settle(one.time, (t) =>
    blocking + lost(t) + same.reduce((sum, other) => sum + Math.ceil((t + other.jitter) / other.period) * other.time, 0));
  if (busy === null) return null;
  let worst = 0;
  for (let q = 0; q < Math.ceil((busy + one.jitter) / one.period); q++) {
    const wait = settle(blocking + q * one.time, (w) =>
      blocking + lost(w + one.time) + q * one.time +
      higher.reduce((sum, other) => sum + Math.ceil((w + other.jitter + bit) / other.period) * other.time, 0));
    if (wait === null) return null;
    worst = Math.max(worst, one.jitter + wait - q * one.period + one.time);
  }
  return worst;
}
