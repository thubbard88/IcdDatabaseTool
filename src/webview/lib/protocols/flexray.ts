import type { Frame } from '../../model/types';
import type { BusBound } from '../busBound';
import { parseBitRate } from '../busEdit';
import { rateText } from '../ports';
import { bitLayout, bytesText, parseMs, setting, total } from './read';
import { known, unassessed, type BusView, type CompleteEntry, type WirePart } from './types';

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
  const m = /^\s*(\d+)\s*(words?|bytes?)?\s*$/i.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]) / (/^byte/i.test(m[2] ?? '') ? 2 : 1);
  return Number.isInteger(n) && n <= MAX_WORDS ? n : undefined;
}
function parseSlots(text: string): number | undefined {
  const n = /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;
  return n >= 2 && n <= MAX_SLOTS ? n : undefined;
}
function parseChannels(text: string): Channel[] | undefined {
  const t = text.trim().toUpperCase().replace(/\s*(AND|,|\+|&)\s*/, '');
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

/** The schedule, or why there is none. */
function read(bus: BusView): Schedule | string {
  const bitRate = parseRate(setting(bus, 'Bit rate'));
  const cycleMs = parseCycle(setting(bus, 'Cycle time'));
  const slots = parseSlots(setting(bus, 'Static slots'));
  const slotMs = parseMs(setting(bus, 'Static slot length'));
  const words = parseWords(setting(bus, 'Payload length'));
  const channels = parseChannels(setting(bus, 'Channels'));
  const cannot = (label: string) => `${label} of ${bus.name} cannot be read.`;
  if (bitRate === undefined) return cannot('Bit rate');
  if (cycleMs === undefined) return cannot('Cycle time');
  if (slots === undefined) return cannot('Static slots');
  if (slotMs === undefined) return cannot('Static slot length');
  if (words === undefined) return cannot('Payload length');
  if (!channels) return cannot('Channels');
  if (slots * slotMs > cycleMs * (1 + 1e-9)) return `${slots} static slots of ${bus.name} last ${Number((slots * slotMs).toFixed(3))} ms, longer than its cycle of ${cycleMs} ms.`;
  if (slotMs < leastSlotMs(words, bitRate) * (1 - 1e-9)) return `Static slot length of ${bus.name} is too short for ${words} words, which need at least ${Number((leastSlotMs(words, bitRate) * 1000).toFixed(1))} µs.`;
  return { bitRate, cycleMs, slots, slotMs, words, channels };
}

export interface SlotAddress { slot: number; base: number; repetition: number; channels: Channel[] }

/** "12, 3/8, A": slot 12, in cycle 3 and every 8th after it, on channel A. All three parts are needed. */
export function parseSlotAddress(text: string | undefined): SlotAddress | undefined {
  const m = /^\s*([1-9]\d*)\s*,\s*(\d+)\s*\/\s*(\d+)\s*,\s*(.+)$/.exec(text ?? '');
  const channels = m ? parseChannels(m[4]) : undefined;
  if (!m || !channels) return undefined;
  return { slot: Number(m[1]), base: Number(m[2]), repetition: Number(m[3]), channels };
}

function addressProblem(bus: BusView, text: string): string | undefined {
  const a = parseSlotAddress(text);
  if (!a) return `Slot ${text.trim()} cannot be read. Write the slot, the first cycle and how often it repeats, and the channel, such as 12, 0/1, A.`;
  if (!REPETITIONS.includes(a.repetition)) return `A slot repeats every 1, 2, 4, 8, 16, 32 or 64 cycles, not every ${a.repetition}.`;
  if (a.base >= a.repetition) return `The first cycle is ${a.base}, but it must be below the repetition of ${a.repetition}.`;
  const slots = parseSlots(setting(bus, 'Static slots')) ?? MAX_SLOTS;
  if (a.slot > slots) return `Slot ${a.slot} is above the last static slot, ${slots}.`;
  const on = parseChannels(setting(bus, 'Channels'));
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

/**
 * Longest wait from the schedule: a frame queued just after its slot has begun waits one whole repetition for the next,
 * and has arrived by the end of that slot. Holds when nothing is queued more often than its slot comes round. It
 * assumes a frame queued before the slot starts makes that slot, and leaves out the 0.15% a clock may be off.
 */
function bounds(bus: BusView, frames: Frame[]): Map<string, BusBound> {
  const s = read(bus);
  const id = (f: Frame) => f.address?.trim();
  const usable = (f: Frame) => !!id(f) && !addressProblem(bus, id(f)!);
  return new Map(frames.map((f): [string, BusBound] => {
    if (typeof s === 'string') return [f.id, { status: 'unknown', reason: s }];
    if (!id(f)) return [f.id, { status: 'unknown', reason: `No slot has been chosen on ${bus.name}, so its place in the schedule is unknown.` }];
    const bad = addressProblem(bus, id(f)!);
    if (bad) return [f.id, { status: 'unknown', reason: bad }];
    if (frames.some((g) => g !== f && usable(g) && clash(id(f)!, id(g)!))) return [f.id, { status: 'unknown', reason: `Two frames on ${bus.name} use the same slot.` }];
    const everyMs = parseSlotAddress(id(f))!.repetition * s.cycleMs;
    if ((everyMs * f.rateHz) / 1000 > 1 + 1e-9) return [f.id, { status: 'overload', reason: `It is queued every ${Number((1000 / f.rateHz).toPrecision(4))} ms, but its slot comes round every ${everyMs} ms.` }];
    return [f.id, { status: 'bounded', ms: everyMs + s.slotMs + (f.jitterMs ?? 0) }];
  }));
}

const problemWith = (parse: (t: string) => unknown, ask: string) => (t: string) => (parse(t) === undefined ? ask : undefined);

export const flexray: CompleteEntry = {
  name: 'FlexRay',
  screen: 'buses',
  defaults: {
    // 60 slots of 50 µs fill 3 ms of the cycle. 16 words need at least 44.1 µs. A full schedule is not a late one, so the limit only keeps slots free.
    prefix: 'FR-', bitRate: 10_000_000, loadLimitPct: 80, color: '#d7a6f5', fill: '#35264a', rateLabel: 'Bit rate',
    settings: [
      { label: 'Bit rate', initial: '10 Mbit/s', problem: problemWith(parseRate, 'Enter 2.5, 5 or 10 Mbit/s.') },
      { label: 'Cycle time', initial: '5 ms', problem: problemWith(parseCycle, 'Enter a time up to 16 ms, for example 5 ms.') },
      { label: 'Static slots', initial: '60', problem: problemWith(parseSlots, 'Enter a number from 2 to 1023.') },
      { label: 'Static slot length', initial: '50 µs', problem: problemWith(parseMs, 'Enter a time, for example 50 µs.') },
      { label: 'Payload length', initial: '16 words', problem: problemWith(parseWords, 'Enter 0 to 127 words of two bytes. Every static slot carries the same.') },
      { label: 'Channels', initial: 'A and B', problem: problemWith(parseChannels, 'Enter A, B or A and B.') },
      { label: 'Load limit', initial: '80%' },
    ],
  },
  kind: (bus) => ['FlexRay', bus.bitRate && rateText(bus.bitRate), parseCycle(setting(bus, 'Cycle time')) && `${parseCycle(setting(bus, 'Cycle time'))} ms cycle`].filter(Boolean).join(', '),
  unreadable: (bus) => { const s = read(bus); return typeof s === 'string' ? s : undefined; },
  address: {
    noun: 'slot', title: 'Slot, cycle and channel', placeholder: '12, 0/1, A',
    problem: addressProblem,
    of: (f) => ({ text: f.address?.trim() || undefined, name: f.label }),
    clash,
    // In the static segment the frame ID is the slot number.
    code: (text) => parseSlotAddress(text)?.slot,
  },
  payload: {
    limit: (bus) => {
      const words = parseWords(setting(bus, 'Payload length'));
      return words === undefined ? unassessed(`Payload length of ${bus.name} cannot be read.`) : known({ bytes: words * 2, why: `a static slot of ${words} words` });
    },
    // The length field counts words.
    sizes: { next: (n) => n + (n % 2), what: 'a whole number of two-byte words' },
    text: (n) => (n === undefined ? undefined : bytesText(n)),
  },
  wire: (bus) => {
    const s = read(bus);
    if (typeof s === 'string') return unassessed(s);
    // Every static frame is sent at the full payload length, whatever it is filled with.
    const start = START_BITS[s.bitRate][1];
    const parts: WirePart[] = [{ what: 'Frame', bits: flexrayBits(s.words, start), bitRate: s.bitRate }, { what: 'Idle after it', bits: IDLE_BITS, bitRate: s.bitRate }];
    return known({ bits: total(parts), ms: (total(parts) / s.bitRate) * 1000, parts });
  },
  /** Slots in use out of those there are, on the busier channel. A slot is taken whether or not there is anything to send. */
  load: (bus, frames) => {
    const s = read(bus);
    if (typeof s === 'string') return unassessed(s);
    const lost = frames.find((f) => !f.address?.trim() || addressProblem(bus, f.address));
    if (lost) return unassessed(`${lost.label ?? lost.id} has no usable slot.`);
    const bits = flexrayBits(s.words, START_BITS[s.bitRate][1]);
    const perChannel = s.channels.map((c) => frames.map((f) => parseSlotAddress(f.address)!).filter((a) => a.channels.includes(c)).reduce((n, a) => n + 1 / a.repetition, 0));
    const perCycle = Math.max(...perChannel);
    const framesPerSecond = (perCycle * 1000) / s.cycleMs;
    return known({ pct: (perCycle / s.slots) * 100, framesPerSecond, bitsPerSecond: framesPerSecond * bits });
  },
  loadText: {
    row: (frames) => `${frames.length} ${frames.length === 1 ? 'slot' : 'slots'}, ${bytesText(frames[0].payloadBytes ?? 0)}`,
    total: (bus, l) => {
      const slots = parseSlots(setting(bus, 'Static slots')) ?? 0;
      return `${Number(((l.pct * slots) / 100).toFixed(2))} of ${slots} static slots a cycle, on the busier channel`;
    },
    counts: 'slot',
  },
  delay: { kind: 'schedule', bounds },
  assumption: () => known('Counts static slots in use. Delay assumes a frame can be queued just after its slot has begun, so it waits one whole repetition. The dynamic segment is not modelled.'),
  singleTransmitter: false,
  packing: (bus) => {
    const words = parseWords(setting(bus, 'Payload length'));
    if (words === undefined) return unassessed(`Payload length of ${bus.name} cannot be read.`);
    return known({ style: 'bits', capacityBits: words * 16, payloadFor: (n) => { const even = Math.max(2, n + (n % 2)); return even <= words * 2 ? even : undefined; } });
  },
  drawing: { layout: (bytes) => ({ ...bitLayout(bytes), major: 16, tickNote: 'One row per byte, two rows to a word, thin lines between bits.' }) },
  ports: {},
};
