import type { Frame } from '../model/types';
import type { BusBound } from '../busBound';
import { limitHelp, LOAD } from './help';
import { bitLayout, bytesText, hasLines, parseBitRate, parseMs, rateText, take } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type Reader } from './types';

/**
 * The static segment of FlexRay, from "FlexRay Communications System Protocol Specification, Version 2.1 Revision A"
 * (2005), called "the specification" here. The dynamic segment, symbol window and idle time are not modelled: they
 * only appear as the part of the cycle the static slots leave free.
 */

/** Table A-1. */
const MAX_CYCLE_MS = 16;
const MAX_SLOTS = 1023;
const MAX_WORDS = 127;
const IDLE_BITS = 11;
const CLOCK_DEVIATION = 0.0015;
/** Bits in the transmission start sequence, fewest and most, by bit rate: tables B-12 and B-33. */
const START_BITS: Record<number, [number, number]> = { 2_500_000: [3, 5], 5_000_000: [4, 8], 10_000_000: [6, 15] };
/**
 * Values for version 2.1 in AUTOSAR R22-11, "Specification of FlexRay Interface", FrIfCycleRepetition. Version 3.0
 * adds 5, 10, 20, 40 and 50, which do not divide the 64 cycles modelled here.
 */
const REPETITIONS = [1, 2, 4, 8, 16, 32, 64];

type Channel = 'A' | 'B';
interface Schedule { bitRate: number; cycleMs: number; slots: number; slotMs: number; words: number; channels: Channel[] }

/** Equations 9 and 10: start sequence, frame start 1, header and trailer 80, 20 for each two-byte word, frame end 2. */
export const flexrayBits = (words: number, startBits: number) => startBits + 1 + 80 + 20 * words + 2;

function parseWords(text: string): number | undefined {
  const m = /^\s*(\d+)\s*(?:(words?|bytes?)\s*)?$/i.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]) / (/^byte/i.test(m[2] ?? '') ? 2 : 1);
  return Number.isInteger(n) && n <= MAX_WORDS ? n : undefined;
}
function parseSlots(text: string): number | undefined {
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
  return n >= 2 && n <= MAX_SLOTS ? n : undefined;
}
function parseChannels(text: string): Channel[] | undefined {
  const t = text.trim().toUpperCase().replace(/(?<!\s)\s*(AND|,|\+|&)\s*/, '');
  return t === 'A' ? ['A'] : t === 'B' ? ['B'] : t === 'AB' ? ['A', 'B'] : undefined;
}
function parseCycle(text: string): number | undefined {
  const ms = parseMs(text);
  return ms !== undefined && ms <= MAX_CYCLE_MS ? ms : undefined;
}
function parseRate(text: string): number | undefined {
  const bps = parseBitRate(text);
  return bps !== undefined && bps in START_BITS ? bps : undefined;
}

/**
 * No slot shorter than this can hold the frame: constraint 15 with everything that can vary at its smallest, which is
 * one macrotick of 1 µs either side, the shortest start sequence and no propagation delay. A slot can need more.
 */
export const leastSlotMs = (words: number, bitRate: number) =>
  (2 + ((flexrayBits(words, START_BITS[bitRate][0]) + IDLE_BITS) / bitRate) * 1e6 * (1 + CLOCK_DEVIATION) / (1 - CLOCK_DEVIATION)) / 1000;

/** None has a usual value: a schedule is made for one bus, so whatever is missing from it is unknown. */
const bitRateReader: Reader<number> = { read: parseRate, hint: 'Enter 2.5, 5 or 10 Mbit/s.' };
const cycleReader: Reader<number> = { read: parseCycle, hint: 'Enter a time up to 16 ms, for example 5 ms.' };
const slotsReader: Reader<number> = { read: parseSlots, hint: 'Enter a number from 2 to 1023.' };
const slotLengthReader: Reader<number> = { read: parseMs, hint: 'Enter a time, for example 50 µs.' };
const wordsReader: Reader<number> = { read: parseWords, hint: 'Enter 0 to 127 words of two bytes. Every static slot carries the same.' };
const channelsReader: Reader<Channel[]> = { read: parseChannels, hint: 'Enter A, B or A and B.' };

/** The schedule as far as it can be read. Undefined when any part of it cannot. */
function scheduleOf(bus: BusView): Schedule | undefined {
  const bitRate = take(bus, 'Bit rate', bitRateReader);
  const cycleMs = take(bus, 'Cycle time', cycleReader);
  const slots = take(bus, 'Static slots', slotsReader);
  const slotMs = take(bus, 'Static slot length', slotLengthReader);
  const words = take(bus, 'Payload length', wordsReader);
  const channels = take(bus, 'Channels', channelsReader);
  return bitRate && cycleMs && slots && slotMs && words !== undefined && channels ? { bitRate, cycleMs, slots, slotMs, words, channels } : undefined;
}

/** Why the parts of the schedule do not fit together. */
function conflict(bus: BusView): string | undefined {
  const s = scheduleOf(bus);
  if (!s) return undefined;
  if (s.slots * s.slotMs > s.cycleMs * (1 + 1e-9)) return `${s.slots} static slots of ${bus.name} last ${Number((s.slots * s.slotMs).toFixed(3))} ms, longer than its cycle of ${s.cycleMs} ms`;
  const least = leastSlotMs(s.words, s.bitRate);
  return s.slotMs < least * (1 - 1e-9) ? `Static slot length of ${bus.name} is too short for ${s.words} words, which need at least ${Number((least * 1000).toFixed(1))} µs` : undefined;
}

export interface SlotAddress { slot: number; base: number; repetition: number; channels: Channel[] }

/** "12, 3/8, A": slot 12, in cycle 3 and every 8th after it, on channel A. All three parts are needed. */
export function parseSlotAddress(text: string | undefined): SlotAddress | undefined {
  const m = /^\s*([1-9]\d*)\s*,\s*(\d+)\s*\/\s*(\d+)\s*,\s*([^]*)$/.exec(text ?? '');
  const channels = m && !hasLines(m[4]) ? parseChannels(m[4]) : undefined;
  if (!m || !channels) return undefined;
  return { slot: Number(m[1]), base: Number(m[2]), repetition: Number(m[3]), channels };
}

function addressProblem(bus: BusView, text: string): string | undefined {
  const a = parseSlotAddress(text);
  if (!a) return `Slot ${text.trim()} cannot be read. Write the slot, the first cycle and how often it repeats, and the channel, such as 12, 0/1, A.`;
  if (!REPETITIONS.includes(a.repetition)) return `A slot repeats every 1, 2, 4, 8, 16, 32 or 64 cycles, not every ${a.repetition}.`;
  if (a.base >= a.repetition) return `The first cycle is ${a.base}, but it must be below the repetition of ${a.repetition}.`;
  const slots = take(bus, 'Static slots', slotsReader) ?? MAX_SLOTS;
  if (a.slot > slots) return `Slot ${a.slot} is above the last static slot, ${slots}.`;
  const on = take(bus, 'Channels', channelsReader);
  const off = on && a.channels.find((c) => !on.includes(c));
  return off ? `${bus.name} has no channel ${off}.` : undefined;
}

/** Repetitions are powers of two, so two frames meet when they agree on the cycles of the more frequent one. */
function clash(x: string, y: string): boolean {
  const [a, b] = [parseSlotAddress(x), parseSlotAddress(y)];
  if (!a || !b || a.slot !== b.slot || !a.channels.some((c) => b.channels.includes(c))) return false;
  const often = Math.min(a.repetition, b.repetition);
  return a.base % often === b.base % often;
}

const usableSlot = (bus: BusView, f: Pick<Frame, 'address'>) => (f.address?.trim() && !addressProblem(bus, f.address) ? parseSlotAddress(f.address) : undefined);

/**
 * Longest wait from the schedule: a frame queued just after its slot has begun waits one whole repetition for the next,
 * and has arrived by the end of that slot. Holds when nothing is queued more often than its slot comes round. It
 * assumes a frame queued before the slot starts makes that slot, and leaves out the 0.15% a clock may be off.
 */
function bounds(bus: BusView, frames: Frame[]): Map<string, BusBound> {
  const s = scheduleOf(bus);
  const id = (f: Frame) => f.address?.trim();
  const usable = (f: Frame) => usableSlot(bus, f) !== undefined;
  return new Map(frames.map((f): [string, BusBound] => {
    if (!s) return [f.id, { status: 'unknown', reason: `The schedule of ${bus.name} cannot be read.` }];
    if (!id(f)) return [f.id, { status: 'unknown', reason: `No slot has been chosen on ${bus.name}, so its place in the schedule is unknown.` }];
    const bad = addressProblem(bus, id(f)!);
    if (bad) return [f.id, { status: 'unknown', reason: bad }];
    if (frames.some((g) => g !== f && usable(g) && clash(id(f)!, id(g)!))) return [f.id, { status: 'unknown', reason: `Two frames on ${bus.name} use the same slot.` }];
    const everyMs = parseSlotAddress(id(f))!.repetition * s.cycleMs;
    if ((everyMs * f.rateHz) / 1000 > 1 + 1e-9) return [f.id, { status: 'overload', reason: `It is queued every ${Number((1000 / f.rateHz).toPrecision(4))} ms, but its slot comes round every ${everyMs} ms.` }];
    return [f.id, { status: 'bounded', ms: everyMs + s.slotMs + (f.jitterMs ?? 0) }];
  }));
}

export const flexray: CompleteEntry = {
  name: 'FlexRay',
  screen: 'buses',
  carries: 'frames',
  defaults: {
    // 60 slots of 50 µs fill 3 ms of the cycle. 16 words need at least 44.1 µs. A full schedule is not a late one, so the limit only keeps slots free.
    prefix: 'FR-', bitRate: 10_000_000, loadLimitPct: 80, color: '#d7a6f5', fill: '#35264a', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '10 Mbit/s', reader: bitRateReader,
        help: {
          text: 'How many bits each channel sends in a second: 2.5, 5 or 10 million.',
          affects: LOAD,
          changes: 'Whether a frame fits in its static slot. If it does not, load and timing are not assessed. If it does, neither depends on the speed, because the schedule decides both. Checks compare it with the rates each connected port supports.',
        },
      },
      { label: 'Cycle time', initial: '5 ms', reader: cycleReader,
        help: {
          text: 'How long the schedule takes before it starts again, up to 16 ms.',
          affects: ['timing', 'checks'],
          changes: 'The longest delay, because a frame can wait a whole cycle or more for its slot. The load does not change, because it counts slots. If the static slots do not fit in the cycle, load and timing are not assessed.',
        },
      },
      { label: 'Static slots', initial: '60', reader: slotsReader,
        help: {
          text: 'How many fixed places for a frame each cycle has.',
          affects: [...LOAD, 'code'],
          changes: 'Load, which is the share of these slots in use. It is also the last slot a frame can have. A frame in a later one is an error, and is left out of load, timing and generated code.',
        },
      },
      { label: 'Static slot length', initial: '50 µs', reader: slotLengthReader,
        help: {
          text: 'How long each static slot lasts.',
          affects: ['timing', 'checks'],
          changes: 'The longest delay, which ends with the slot. If the slot is too short for the payload, or all the slots are longer than the cycle, load and timing are not assessed.',
        },
      },
      { label: 'Payload length', initial: '16 words', reader: wordsReader,
        help: {
          text: 'How much data every static slot carries, in words of two bytes. All static slots carry the same.',
          affects: ['checks', 'code'],
          changes: 'The largest payload allowed. A frame above it is an error, and is left out of generated code. If the slot is too short for this payload, load and timing are not assessed.',
        },
      },
      { label: 'Channels', initial: 'A and B', reader: channelsReader,
        help: {
          text: 'Which of the two channels this bus has: A, B, or A and B.',
          affects: [...LOAD, 'code'],
          changes: 'Where a frame can be sent. A frame on a channel the bus does not have is an error, and is left out of load, timing and generated code. The load is that of the busier channel.',
        },
      },
      { label: 'Load limit', initial: '80%', help: limitHelp },
    ],
  },
  kind: (bus) => { const cycle = take(bus, 'Cycle time', cycleReader); return `FlexRay${bus.bitRate ? `, ${rateText(bus.bitRate)}` : ''}${cycle ? `, ${cycle} ms cycle` : ''}`; },
  conflict,
  address: {
    noun: 'slot', title: 'Slot, cycle and channel', placeholder: '12, 0/1, A',
    problem: addressProblem,
    of: (f) => ({ text: f.address?.trim() || undefined, name: f.label }),
    clash,
    // In the static segment the frame ID is the slot number.
    code: (text) => { const a = parseSlotAddress(text); return a && String(a.slot); },
  },
  payload: {
    limit: (bus) => { const words = take(bus, 'Payload length', wordsReader)!; return known({ bytes: words * 2, why: `a static slot of ${words} words` }); },
    rests: ['Payload length'],
    // The length field counts words.
    sizes: { next: (n) => n + (n % 2), what: 'a whole number of two-byte words' },
  },
  wire: (bus) => {
    const s = scheduleOf(bus);
    if (!s) return unassessed(`The schedule of ${bus.name} cannot be read.`);
    // Every static frame is sent at the full payload length, whatever it is filled with.
    return known([{ what: 'Frame', bits: flexrayBits(s.words, START_BITS[s.bitRate][1]), bitRate: s.bitRate }, { what: 'Idle after it', bits: IDLE_BITS, bitRate: s.bitRate }]);
  },
  /** Slots in use out of those there are, on the busier channel. A slot is taken whether or not there is anything to send. */
  load: (bus, frames) => {
    const s = scheduleOf(bus)!;
    const used = frames.flatMap((f) => usableSlot(bus, f) ?? []);
    const perCycle = Math.max(...s.channels.map((c) => used.filter((a) => a.channels.includes(c)).reduce((n, a) => n + 1 / a.repetition, 0)));
    const framesPerSecond = (perCycle * 1000) / s.cycleMs;
    return { pct: (perCycle / s.slots) * 100, framesPerSecond, bitsPerSecond: framesPerSecond * flexrayBits(s.words, START_BITS[s.bitRate][1]) };
  },
  loadText: {
    row: (frames) => `${frames.length} ${frames.length === 1 ? 'frame' : 'frames'}, ${frames.every((f) => f.payloadBytes === frames[0].payloadBytes) ? bytesText(frames[0].payloadBytes ?? 0) : 'of several sizes'}`,
    total: (bus, l) => { const { slots } = scheduleOf(bus)!; return `${Number(((l.pct * slots) / 100).toFixed(2))} of ${slots} static slots a cycle, on the busier channel`; },
    counts: 'frame',
  },
  delay: { kind: 'schedule', noPriority: 'FlexRay frames in static slots have no priority. The slot decides when a frame is sent.', bounds },
  assumption: () => 'Counts static slots in use. Delay assumes a frame can be queued just after its slot has begun, so it waits one whole repetition. The dynamic segment is not modelled.',
  singleTransmitter: false,
  schedule: undefined,
  packing: { style: 'bits', note: 'Each frame needs a static slot of its own. FlexRay sets no byte order, so this proposal uses little-endian, with bit 0 the least significant bit of byte 0. Confirm it with every unit.' },
  drawing: { layout: (bytes) => ({ ...bitLayout(bytes), major: 16, tickNote: 'One row per byte, two rows to a word, thin lines between bits.' }) },
  ports: {},
};
