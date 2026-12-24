import type { Bus, CodeField, Frame, Layout, LayoutField, Message, Project, Realization, Signal } from '../model/types';
import { BNR_DATA_BITS, bnrFields, sizeBnr, type BnrSize } from './bnr';
import { busLoad, limitText } from './busLoad';
import { INTEL } from './byteOrder';
import type { Outcome } from './endToEndDelay';
import { CLASSIC_CAN_BYTES, payloadLimit } from './framing';
import { frameLabel } from './frames';
import { joins } from './ports';
import { busByName, canTransmit, list, messageById, plural, publishersOf, realizationsOf, signalById, subscribersOf } from './routing';
import { timingPaths } from './timing';
import { numberFrames, usedIds } from './usedIds';

/**
 * Proposes realizations for a message from its signal requirements: which
 * buses carry it, how each signal is sized, and how the fields are packed into
 * frames. Pure: the project is never changed here; `applyAssignment` returns a
 * new project with a proposal in it.
 */

export interface AssignOptions {
  /** Redo buses that already carry this message, replacing what is there. */
  replace?: boolean;
  /**
   * Send a signal faster than its update rate when that is what it takes to
   * meet its latency limit. On unless set to false.
   */
  meetLatency?: boolean;
  /** Consider only these buses. */
  buses?: string[];
}

/** bus name → signal ID → the rate to send that signal at. */
type RateOverrides = Record<string, Record<string, number>>;

/** Rates a frame may be sent at when one has to be chosen. */
const STANDARD_RATES_HZ = [1, 2, 5, 10, 20, 25, 40, 50, 100, 200, 250, 400, 500, 1000];

/** One field in a proposed frame, before it is placed. */
interface Sized {
  signal: Signal;
  /** Index of the signal in the message, used for its colour. */
  index: number;
  bits: number;
  scale?: number;
  offset?: number;
  /** 'float32' for an unscaled 32-bit float. ARINC 429 sizes its numbers again, as BNR. */
  encoding: 'bool' | 'enum' | 'unsigned' | 'float32';
}

export interface ProposedFrame {
  frame: Frame;
  /** Signal IDs carried, in layout order. */
  signalIds: string[];
  bitsUsed: number;
  bitsTotal: number;
  layout: Layout;
}

/** How a signal fares on a proposed realization, from the same result every other view uses. */
export interface SignalMargin extends Outcome {
  signalId: string;
  name: string;
  limitMs: number;
}

export interface ProposedRealization {
  realization: Realization;
  /** Realizations of this message on this bus that it replaces. */
  replaces: string[];
  /** Why this bus was chosen. */
  reason: string;
  frames: ProposedFrame[];
  bitsUsed: number;
  bitsSpare: number;
  load: { beforePct: number; afterPct: number; beforeText: string; afterText: string; limitPct?: number; over: boolean };
  margins: SignalMargin[];
}

export interface Proposal {
  messageId: string;
  replace: boolean;
  realizations: ProposedRealization[];
  /** Buses left alone because the message is already realized there and replace is off. */
  skipped: { bus: string; realizationIds: string[] }[];
  warnings: string[];
  /** Set when there is nothing to assign: says why. */
  empty?: string;
  /** Signals sent faster than their update rate so they meet their latency limit. */
  raised: { bus: string; signalId: string; name: string; neededHz?: number; sentHz: number; limitMs: number }[];
}

/** The nine signal colours of the sample, in order. */
export const SIGNAL_COLORS = ['#6cb0ff', '#f2a654', '#7dd3a8', '#d7a6f5', '#f28b8b', '#e8d46a', '#8fd6e8', '#b8c0cc', '#c9b79c'];
const PROTOCOL_COLORS = { label: '#8fd6e8', sdi: '#e8d46a', ssm: '#f28b8b', parity: '#7dd3a8' };

const RS422_PAYLOAD_BYTES = 64;
/** Bits 11 to 29 of a discrete word. */
const A429_DATA_BITS = 19;
const A429_DATA_START = 10;
/** Used only when no signal in the message states a rate. */
const FALLBACK_RATE_HZ = 10;

const MINUS = '−';
const num = (n: number) => (n < 0 ? MINUS + String(-n) : String(n));
const hz = (n: number) => `${n} Hz`;
const bare = (name: string) => name.replace(/^\[|\]$/g, '');

// ---------------------------------------------------------------------------
// Sizing

function parseResolution(s: Signal): number | undefined {
  if (s.resolution === undefined) return undefined;
  const n = Number(s.resolution.trim());
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const bitsFor = (maxCount: number) => Math.max(1, Math.ceil(Math.log2(maxCount + 1)));

/** How many bits a signal needs, and how it is encoded. Pushes a warning when it has to guess. */
function size(s: Signal, index: number, warnings: string[]): Sized {
  if (s.type === 'bool') return { signal: s, index, bits: 1, encoding: 'bool' };
  if (s.type === 'enum') {
    const values = s.enumValues ?? [];
    if (values.length === 0) {
      warnings.push(`${s.name} has no enumeration values, so it is given 8 bits. Define its values in Signals to size it properly.`);
      return { signal: s, index, bits: 8, encoding: 'enum' };
    }
    return { signal: s, index, bits: bitsFor(Math.max(0, ...values.map((v) => v.value))), encoding: 'enum' };
  }
  const res = parseResolution(s);
  if (s.min !== undefined && s.max !== undefined && res !== undefined && s.max > s.min) {
    // Round away floating-point noise: 1 / 0.001 must count 1000, not 1000.0000000000001.
    const counts = Math.round(((s.max - s.min) / res) * 1e6) / 1e6;
    return { signal: s, index, bits: bitsFor(counts), scale: res, offset: s.min, encoding: 'unsigned' };
  }
  if (s.type === 'uint') {
    warnings.push(`${s.name} has no numeric range and resolution, so it is sent as a 16-bit unsigned value.`);
    return { signal: s, index, bits: 16, encoding: 'unsigned' };
  }
  warnings.push(`${s.name} has no numeric range and resolution, so it is sent as a 32-bit float.`);
  return { signal: s, index, bits: 32, encoding: 'float32' };
}

// ---------------------------------------------------------------------------
// Fields

export const snake = (name: string) =>
  bare(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
export const pascal = (name: string) =>
  bare(name)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('');
export const codeUnit = (u: string) => u.replace(/°C/g, 'degC').replace(/°F/g, 'degF').replace(/°/g, 'deg');
const rawType = (bits: number) => (bits <= 8 ? 'u8' : bits <= 16 ? 'u16' : 'u32');

/** Short uppercase abbreviation, unique within `taken`. */
export function makeTag(name: string, taken: Set<string>): string {
  const words = bare(name).split(/[^A-Za-z0-9]+/).filter(Boolean);
  let base = words.length > 1 ? words.slice(0, 4).map((w) => w[0]).join('') : (words[0] ?? 'SIG').slice(0, 4);
  base = base.toUpperCase() || 'SIG';
  let tag = base;
  for (let n = 2; taken.has(tag); n++) tag = base + n;
  taken.add(tag);
  return tag;
}

function rangeText(layout: Layout, start: number, len: number): string {
  const a = start + layout.origin;
  const b = a + len - 1;
  return a === b ? `${layout.unit} ${a}` : `${layout.unit}s ${a}–${b}`;
}

function enumText(s: Signal): string {
  const values = (s.enumValues ?? []).filter((v) => !v.reserved);
  return values.length ? values.map((v) => `${v.value} ${v.name}`).join(', ') : 'values not defined';
}

function codeFor(z: Sized, bits: number, raw?: string): CodeField {
  const s = z.signal;
  const code: CodeField = { name: snake(s.name), value: '', raw: raw ?? rawType(bits) };
  if (s.unit) code.unit = codeUnit(s.unit);
  if (z.encoding === 'bool') code.value = 'bool';
  else if (z.encoding === 'enum') code.value = s.enumValues?.length ? pascal(s.name) : rawType(bits);
  else if (z.encoding === 'float32') code.value = 'float';
  else code.value = s.type === 'uint' && z.scale === undefined ? rawType(bits) : 'float';
  if (z.scale !== undefined && z.scale !== 1) code.scale = z.scale;
  if (z.offset !== undefined && z.offset !== 0) code.offset = z.offset;
  return code;
}

/** A layout field for a signal. `len` is in layout units; `bits` is what the field holds. */
function signalField(layout: Layout, z: Sized, start: number, len: number, tags: Set<string>, opts: { bytes?: boolean } = {}): LayoutField {
  const s = z.signal;
  const where = rangeText(layout, start, len);
  const unit = s.unit ? ' ' + s.unit : '';
  let detail: string;
  let code: CodeField;
  if (opts.bytes) {
    // Byte-aligned datagram field.
    if (z.encoding === 'bool') detail = `${where} · uint8 · 1 = true`;
    else if (z.encoding === 'enum') detail = `${where} · uint${len * 8} · ${enumText(s)}`;
    else if (s.type === 'uint') detail = `${where} · uint32${unit ? ' ·' + unit : ''}`;
    else detail = `${where} · float32${unit ? ' ·' + unit : ''}`;
    const raw = z.encoding === 'bool' || z.encoding === 'enum' ? rawType(len * 8) : s.type === 'uint' ? 'u32' : 'float';
    code = { ...codeFor({ ...z, scale: undefined, offset: undefined }, len * 8, raw), value: z.encoding === 'bool' ? 'bool' : z.encoding === 'enum' ? (s.enumValues?.length ? pascal(s.name) : raw) : s.type === 'uint' ? 'u32' : 'float' };
  } else if (z.encoding === 'bool') {
    detail = `${where} · 1 = true`;
    code = codeFor(z, len, 'u8');
  } else if (z.encoding === 'enum') {
    detail = `${where} · ${enumText(s)}`;
    code = codeFor(z, len);
  } else if (z.encoding === 'float32') {
    detail = `${where} · float32${unit ? ' ·' + unit : ''}`;
    code = codeFor(z, len, 'float');
  } else {
    const parts = [where, 'unsigned', `${z.scale ?? 1}${unit}/LSB`];
    if (z.scale !== undefined) parts.push(`offset ${num(z.offset ?? 0)}${unit}`);
    detail = parts.join(' · ');
    code = codeFor(z, len);
  }
  return { tag: makeTag(s.name, tags), name: s.name, start, len, color: SIGNAL_COLORS[z.index % SIGNAL_COLORS.length], detail, signalId: s.id, code };
}

// ---------------------------------------------------------------------------
// Packing

interface Packed {
  label: string;
  rateHz: number;
  fields: Sized[];
}

/** Required rate of a signal; on-change and rate-less signals ride with the fastest. */
const rateOf = (s: Signal, fastest: number) => (s.onChange || s.rateHz === undefined ? fastest : s.rateHz);

/** Groups by rate, then first-fit, widest first, into frames of `capacity` bits. */
function packBits(sized: Sized[], fastest: number, capacity: number): Packed[] {
  const rates = [...new Set(sized.map((z) => rateOf(z.signal, fastest)))].sort((a, b) => b - a);
  const frames: Packed[] = [];
  for (const rate of rates) {
    const group = sized.filter((z) => rateOf(z.signal, fastest) === rate).sort((a, b) => b.bits - a.bits || a.index - b.index);
    const bins: { used: number; fields: Sized[] }[] = [];
    for (const z of group) {
      const bin = bins.find((b) => b.used + z.bits <= capacity);
      if (bin) {
        bin.fields.push(z);
        bin.used += z.bits;
      } else bins.push({ used: z.bits, fields: [z] });
    }
    for (const bin of bins) frames.push({ label: '', rateHz: rate, fields: bin.fields });
  }
  frames.forEach((f, i) => (f.label = frames.length > 1 ? `Frame ${i + 1}` : ''));
  return frames;
}

/** `order` is left out when it is not known: a layout never gets one by default. */
export function bitLayout(total: number, order: Pick<Layout, 'byteOrder' | 'bitNumbering'> = {}): Layout {
  return {
    unit: 'bit', total, perRow: 8, major: 8, reversed: true, origin: 0, ...order, colLeft: 'bit 7', colRight: 'bit 0',
    tickNote: 'One row per byte, thin lines between bits.', fields: [],
  };
}

export function byteLayout(total: number, order: Pick<Layout, 'byteOrder'> = {}): Layout {
  return {
    unit: 'byte', total, perRow: 8, major: 4, reversed: false, origin: 0, ...order, colLeft: 'byte +0', colRight: 'byte +7',
    tickNote: 'Eight bytes per row, thin lines between bytes, heavy lines every 4.', fields: [],
  };
}

export function a429Layout(): Layout {
  return {
    unit: 'bit', total: 32, perRow: 32, major: 8, reversed: true, origin: 1, colLeft: 'bit 32', colRight: 'bit 1',
    tickNote: 'One 32-bit word, thin lines between bits, heavy lines every 8.', fields: [],
  };
}

const nextOctal = (s: string) => (parseInt(s, 8) + 1).toString(8);

function freeLabel(start: string, used: Set<string>): string {
  let l = start;
  while (used.has(l)) l = nextOctal(l);
  used.add(l);
  return l;
}

// ---------------------------------------------------------------------------
// Per-protocol builders

interface Built {
  frames: ProposedFrame[];
  title: string;
  rateNote: string;
  note?: string;
}

const names = (zs: Sized[]) => list(zs.map((z) => z.signal.name));
const allOf = (n: number) => (n === 1 ? 'the signal' : n === 2 ? 'both signals' : `all ${n} signals`);

function buildBitPacked(message: Message, bus: Bus, id: string, sized: Sized[], fastest: number, warnings: string[]): Built {
  const capacity = (bus.protocol === 'CAN' ? CLASSIC_CAN_BYTES : RS422_PAYLOAD_BYTES) * 8;
  const packed = packBits(sized, fastest, capacity);
  const frames = packed.map((p, n): ProposedFrame => {
    const used = p.fields.reduce((n, z) => n + z.bits, 0);
    const bytes = Math.max(1, Math.ceil(used / 8));
    // A choice on both: neither CAN nor RS-422 sets an order. The note says which was made.
    const layout = bitLayout(bytes * 8, INTEL);
    const tags = new Set<string>();
    let at = 0;
    for (const z of p.fields) {
      layout.fields.push(signalField(layout, z, at, z.bits, tags));
      at += z.bits;
    }
    const frame: Frame = { id: `${id}-F${n + 1}`, rateHz: p.rateHz, payloadBytes: bytes, layout, code: { bytes } };
    if (p.label) {
      frame.label = p.label;
      frame.code = { name: `${message.name}_F${n + 1}`, bytes };
    }
    const signalIds = p.fields.map((z) => z.signal.id);
    if (packed.length > 1) frame.signalIds = signalIds;
    if (bytes > capacity / 8) warnings.push(`${bus.name}: a frame needs ${bytes} bytes, more than the ${capacity / 8}-byte payload.`);
    return { frame, signalIds, bitsUsed: used, bitsTotal: bytes * 8, layout };
  });

  const can = bus.protocol === 'CAN';
  const sizeWord = can ? 'DLC' : 'bytes';
  const onChange = sized.filter((z) => z.signal.onChange || z.signal.rateHz === undefined);
  const rideNote = onChange.length ? ` ${names(onChange)} ${onChange.length === 1 ? 'has' : 'have'} no fixed rate, so ${onChange.length === 1 ? 'it rides' : 'they ride'} in the fastest frame.` : '';
  let title: string;
  let rateNote: string;
  let note: string | undefined;
  if (frames.length === 1) {
    const f = frames[0];
    title = can
      ? `${bus.name} · frame ID not set · DLC ${f.frame.payloadBytes} · transmitted at ${hz(f.frame.rateHz)} · ${id}`
      : `${bus.name} · frame ID not set · ${plural(f.frame.payloadBytes ?? 0, 'byte')} · transmitted at ${hz(f.frame.rateHz)} · ${id}`;
    rateNote = `One frame at ${hz(f.frame.rateHz)}, the fastest rate any of its signals needs, carries ${allOf(sized.length)}.${rideNote}`;
  } else {
    const sizes = frames.map((f) => f.frame.payloadBytes).join(', ');
    const rates = [...new Set(frames.map((f) => f.frame.rateHz))].map(String);
    title = `${bus.name} · ${frames.length} frames, IDs not set · ${sizeWord} ${sizes} · ${list(rates)} Hz · ${id}`;
    rateNote =
      'Signals are grouped by the rate they need: ' +
      packed.map((p) => `${p.label.toLowerCase()} at ${hz(p.rateHz)} carries ${names(p.fields)}`).join('; ') +
      '.' + rideNote;
  }
  if (!can) note = (note ? note + ' ' : '') + 'RS-422 sets no byte order, so this proposal uses little-endian, with bit 0 the least significant bit of byte 0. Confirm it with both units. Sync, length and checksum bytes are not drawn; add them to the layout as protocol fields.';
  else note = (note ? note + ' ' : '') + 'Intel byte order; bit 0 is the least significant bit of byte 0.';
  return { frames, title, rateNote, note };
}

function buildEthernet(bus: Bus, id: string, sized: Sized[], fastest: number, warnings: string[]): Built {
  const bytesOf = (z: Sized) => (z.encoding === 'bool' ? 1 : z.encoding === 'enum' ? Math.ceil(z.bits / 8) : 4);
  // Four-byte values first, so every one sits on a four-byte boundary.
  const ordered = [...sized.filter((z) => bytesOf(z) === 4), ...sized.filter((z) => bytesOf(z) !== 4)];
  const total = Math.max(1, ordered.reduce((n, z) => n + bytesOf(z), 0));
  const layout = byteLayout(total, { byteOrder: 'big' });
  const tags = new Set<string>();
  let at = 0;
  for (const z of ordered) {
    layout.fields.push(signalField(layout, z, at, bytesOf(z), tags, { bytes: true }));
    at += bytesOf(z);
  }
  const limit = payloadLimit(bus)?.bytes;
  if (limit !== undefined && total > limit) warnings.push(`${bus.name}: the datagram needs ${total} bytes, more than ${limit} fit in one UDP payload.`);
  const frame: Frame = { id: `${id}-F1`, rateHz: fastest, payloadBytes: total, layout, code: { bytes: total } };
  return {
    frames: [{ frame, signalIds: ordered.map((z) => z.signal.id), bitsUsed: total * 8, bitsTotal: total * 8, layout }],
    title: `${bus.name} · UDP port [PORT] · ${total}-byte payload · transmitted at ${hz(fastest)} · ${id}`,
    rateNote: `One datagram at ${hz(fastest)}, the fastest rate any of its signals needs, carries ${allOf(sized.length)}.`,
    note: 'Ethernet, IP and UDP headers are not drawn. Numeric values are float32, others one byte each. Values longer than one byte are big-endian, which is network order.',
  };
}

export function a429Protocol(label: string, ssm: string): LayoutField[] {
  return [
    { tag: 'LBL', name: 'Label', start: 0, len: 8, color: PROTOCOL_COLORS.label, detail: `bits 1–8 · octal ${label}` },
    { tag: 'SDI', name: 'Source / destination', start: 8, len: 2, color: PROTOCOL_COLORS.sdi, detail: 'bits 9–10 · 00 = all receivers', code: { name: 'sdi', value: 'u8', raw: 'u8' } },
    { tag: 'SSM', name: 'Sign / status matrix', start: 29, len: 2, color: PROTOCOL_COLORS.ssm, detail: `bits 30–31 · ${ssm}`, code: { name: 'ssm', value: 'u8', raw: 'u8' } },
    { tag: 'PAR', name: 'Parity', start: 31, len: 1, color: PROTOCOL_COLORS.parity, detail: 'bit 32 · odd' },
  ];
}

const A429_TAGS = ['LBL', 'SDI', 'SSM', 'PAR'];

/** Without a range a float fills the word and a count keeps the 16 bits it has elsewhere. */
function bnrSizeOf(z: Sized): BnrSize {
  const { min, max } = z.signal;
  if (z.scale !== undefined && min !== undefined && max !== undefined) return sizeBnr(min, max, z.scale);
  return z.encoding === 'float32' ? { dataBits: BNR_DATA_BITS, neededBits: BNR_DATA_BITS } : { dataBits: z.bits, neededBits: z.bits, scale: 1 };
}

function buildA429(p: Project, bus: Bus, id: string, sized: Sized[], fastest: number, replaced: string[], warnings: string[]): Built {
  const used = new Set(
    p.realizations
      .filter((r) => r.bus === bus.name && !r.example && !replaced.includes(r.id))
      .flatMap((r) => r.frames.flatMap((f) => { const label = frameLabel(bus, f) ?? f.label; return label ? [label] : []; })),
  );
  const numeric = sized.filter((z) => z.encoding === 'unsigned' || z.encoding === 'float32');
  const discrete = sized.filter((z) => z.encoding === 'bool' || z.encoding === 'enum');
  const frames: ProposedFrame[] = [];
  const word = (label: string, rateHz: number, fields: Sized[], ssm: string, data: LayoutField[], bits: number) => {
    const layout = a429Layout();
    const [lbl, sdi, ssmField, par] = a429Protocol(label, ssm);
    layout.fields = [lbl, sdi, ...data, ssmField, par];
    frames.push({ frame: { id: `${id}-F${frames.length + 1}`, label, address: '0' + label, rateHz, signalIds: fields.map((z) => z.signal.id), layout, code: { name: `Label_${label}`, bytes: 4 } }, signalIds: fields.map((z) => z.signal.id), bitsUsed: bits, bitsTotal: A429_DATA_BITS, layout });
  };

  let numLabel = '300';
  for (const z of numeric) {
    const s = z.signal;
    const size = bnrSizeOf(z);
    if (size.scale === undefined) warnings.push(`${s.name} has no range and resolution; on ${bus.name} it gets all ${BNR_DATA_BITS} BNR data bits with its scale not set.`);
    else if (size.neededBits > BNR_DATA_BITS) {
      const unit = s.unit ? ' ' + s.unit : '';
      warnings.push(`${s.name} needs ${size.neededBits} data bits at ${z.scale}${unit}, but an ARINC 429 BNR word holds ${BNR_DATA_BITS}. On ${bus.name} it is sent at ${size.scale}${unit} per count, which holds its range but misses its resolution. Coarsen the resolution or split the signal.`);
    }
    numLabel = freeLabel(numLabel, used);
    const value = { tag: makeTag(s.name, new Set([...A429_TAGS, 'PAD', 'SGN'])), name: s.name, color: SIGNAL_COLORS[z.index % SIGNAL_COLORS.length], signalId: s.id };
    const negative = z.scale === undefined ? z.encoding === 'float32' : s.min! < 0;
    word(numLabel, rateOf(s, fastest), [z], '11 = normal operation', bnrFields(value, codeFor(z, 32), size, s.unit, negative), size.dataBits + 1);
  }
  // Discrete words: first-fit into the 19 data bits, in message order.
  const bins: Sized[][] = [];
  for (const z of discrete) {
    const bin = bins.find((b) => b.reduce((n, x) => n + x.bits, 0) + z.bits <= A429_DATA_BITS);
    if (bin) bin.push(z);
    else bins.push([z]);
  }
  let discLabel = '270';
  for (const bin of bins) {
    discLabel = freeLabel(discLabel, used);
    const tags = new Set(A429_TAGS);
    const data: LayoutField[] = [];
    let at = A429_DATA_START;
    for (const z of bin) {
      if (z.bits > A429_DATA_BITS) warnings.push(`${z.signal.name} needs ${z.bits} bits, but an ARINC 429 discrete word on ${bus.name} holds ${A429_DATA_BITS}. Use smaller values.`);
      const len = Math.min(z.bits, A429_DATA_BITS);
      data.push(signalField(a429Layout(), z, at, len, tags));
      at += len;
    }
    word(discLabel, Math.max(...bin.map((z) => rateOf(z.signal, fastest))), bin, '00 = normal operation', data, at - A429_DATA_START);
  }
  if ([...used].some((l) => parseInt(l, 8) > 0o377)) warnings.push(`${bus.name}: ran out of free labels below 377.`);

  const byRate = new Map<number, string[]>();
  for (const f of frames) byRate.set(f.frame.rateHz, [...(byRate.get(f.frame.rateHz) ?? []), f.frame.label!]);
  const rateNote =
    'Each label is sent at its own signal rate: ' +
    [...byRate.entries()].sort((a, b) => b[0] - a[0]).map(([rate, labels]) => `${list(labels)} at ${hz(rate)}`).join(', ') +
    '.';
  const legend = frames.map((f) => `${f.frame.label} ${f.signalIds.map((s) => bare(signalById(p, s)?.name ?? s)).join(' + ')}`);
  return {
    frames,
    title: `${bus.name} · labels ${frames.map((f) => f.frame.label).join(', ')} · ${id}`,
    rateNote,
    note: `One label per numeric signal, in BNR; bool and enum signals share discrete words. ${legend.join(', ')}.`,
  };
}

// ---------------------------------------------------------------------------
// Proposal

function nextIds(p: Project): () => string {
  let n = Math.max(0, ...[...usedIds(p)].map((id) => /^ICD-PHY-(\d+)$/.exec(id)).map((m) => (m ? Number(m[1]) : 0)));
  return () => `ICD-PHY-${String(++n).padStart(4, '0')}`;
}

const canCarry = (b: Bus) => b.protocol !== 'Discrete' && !!b.bitRate;

/**
 * Proposes realizations for a message. The first pass sends every frame at the
 * fastest update rate its signals need. A signal whose worst-case latency
 * (a full frame period plus bus transfer) then exceeds its limit is given the
 * slowest standard rate that meets the limit, and the frames are packed again.
 */
export function proposeAssignment(p: Project, messageId: string, options: AssignOptions = {}): Proposal {
  let overrides: RateOverrides = {};
  let proposal = propose(p, messageId, options, overrides);
  if (options.meetLatency === false) return proposal;
  for (let pass = 0; pass < 3; pass++) {
    const next: RateOverrides = JSON.parse(JSON.stringify(overrides));
    let changed = false;
    for (const pr of proposal.realizations) {
      for (const late of pr.margins.filter((x) => x.late)) {
        const sentHz = pr.frames.find((f) => f.signalIds.includes(late.signalId))?.frame.rateHz;
        // With no limit on the wait for the bus, sending more often only makes it worse.
        if (!sentHz || late.knownMarginMs === undefined) continue;
        // What is left for the wait to send once bus transfer is taken out.
        const budgetMs = late.knownMarginMs + 1000 / sentHz;
        const rate = budgetMs > 0 ? STANDARD_RATES_HZ.find((r) => r > sentHz && 1000 / r <= budgetMs) : undefined;
        if (!rate) continue;
        (next[pr.realization.bus] ??= {})[late.signalId] = rate;
        changed = true;
      }
    }
    if (!changed) break;
    overrides = next;
    proposal = propose(p, messageId, options, overrides);
  }
  for (const pr of proposal.realizations) {
    const bus = pr.realization.bus;
    const raised = Object.entries(overrides[bus] ?? {}).flatMap(([signalId, sentHz]) => {
      const signal = signalById(p, signalId);
      return signal && signal.latencyMs !== undefined ? [{ bus, signalId, name: signal.name, neededHz: signal.onChange ? undefined : signal.rateHz, sentHz, limitMs: signal.latencyMs }] : [];
    });
    if (!raised.length) continue;
    proposal.raised.push(...raised);
    const note = ' ' + raised.map((r) => `${r.name} is sent at ${hz(r.sentHz)}${r.neededHz ? `, faster than the ${hz(r.neededHz)} it needs,` : ''} to arrive within its ${r.limitMs} ms limit.`).join(' ');
    pr.realization.rateNote = (pr.realization.rateNote ?? '').replace(/, the fastest rate any of its signals needs,/, '') + note;
  }
  return proposal;
}

function propose(p: Project, messageId: string, options: AssignOptions, overrides: RateOverrides): Proposal {
  const replace = !!options.replace;
  const out: Proposal = { messageId, replace, realizations: [], skipped: [], warnings: [], raised: [] };
  const m: Message | undefined = messageById(p, messageId);
  if (!m) return { ...out, empty: `No message ${messageId} in the project.` };
  const signals = m.signalIds.flatMap((sid) => {
    const s = signalById(p, sid);
    return s ? [s] : [];
  });
  if (signals.length === 0) return { ...out, empty: `${m.name} has no signals, so there is nothing to assign. Add signals from the catalogue first.` };

  const pubs = publishersOf(p, m);
  if (pubs.length === 0) {
    out.warnings.push('No publisher: no device publishes this message.');
    return { ...out, empty: `${m.name} has no publisher. Choose one in the routing matrix first.` };
  }
  if (pubs.length > 1) {
    out.warnings.push(`${pubs.length} publishers: a logical message needs exactly one.`);
    return { ...out, empty: `${m.name} has ${pubs.length} publishers (${list(pubs)}). Keep exactly one in the routing matrix first.` };
  }
  const publisher = p.devices.find((d) => d.id === pubs[0])!;
  // Buses the publisher can transmit on: attached, not only as a receiver, with a bit rate.
  const candidates = p.buses.filter(
    (b) => canCarry(b) && canTransmit(p, publisher, b.name) && (!options.buses || options.buses.includes(b.name)),
  );
  if (candidates.length === 0) {
    out.warnings.push(`Publisher is on no bus: ${publisher.id} is attached to no bus that can carry messages.`);
    return { ...out, empty: `${publisher.id} publishes ${m.name} but is on no bus with a bit rate.` };
  }

  const subs = subscribersOf(p, m);
  const existing = realizationsOf(p, m.id);
  const existingOn = (bus: string) => existing.filter((r) => r.bus === bus).map((r) => r.id);
  const attached = (dev: string, bus: string) => {
    const d = p.devices.find((x) => x.id === dev);
    // Ports that could take one more message: this one, unless it is on the bus already.
    return !!d && joins(p, publisher, d, bus, m.id).length > 0;
  };

  // Without replace, buses already carrying the message are kept, and the subscribers they reach are covered.
  const kept = replace ? [] : candidates.filter((b) => existingOn(b.name).length > 0);
  const keptAll = replace ? [] : [...new Set(existing.map((r) => r.bus))];
  for (const b of kept) out.skipped.push({ bus: b.name, realizationIds: existingOn(b.name) });
  const covered = new Set(subs.filter((s) => keptAll.some((bus) => attached(s, bus))));
  const open = candidates.filter((b) => !kept.includes(b));

  if (subs.length === 0) {
    return { ...out, empty: `${m.name} has no subscribers, so there is no bus to choose. Add subscribers in the routing matrix first.` };
  }

  // Greedy cover: the bus reaching most of what is left, ties to the less loaded bus, then by name.
  const loadPct = (b: Bus) => { const l = busLoad(p, b); return l.unassessed ? Number.MAX_VALUE : l.pct; };
  const chosen: { bus: Bus; reach: string[] }[] = [];
  let left = subs.filter((s) => !covered.has(s));
  const pool = [...open];
  while (left.length) {
    const ranked = pool
      .map((bus) => ({ bus, reach: left.filter((s) => attached(s, bus.name)) }))
      .filter((x) => x.reach.length > 0)
      .sort((a, b) => b.reach.length - a.reach.length || loadPct(a.bus) - loadPct(b.bus) || a.bus.name.localeCompare(b.bus.name));
    if (!ranked.length) break;
    const best = ranked[0];
    chosen.push(best);
    pool.splice(pool.indexOf(best.bus), 1);
    left = left.filter((s) => !best.reach.includes(s));
  }
  for (const s of left) out.warnings.push(`${s} subscribes but is reached by no bus ${publisher.id} transmits on.`);

  if (chosen.length === 0) {
    const why = covered.size === subs.length
      ? `Every subscriber already receives ${m.name} on ${list(out.skipped.map((x) => x.bus).length ? out.skipped.map((x) => x.bus) : keptAll)}. Tick “Replace existing realizations” to redo ${keptAll.length === 1 ? 'it' : 'them'}.`
      : `No bus that ${publisher.id} transmits on reaches ${list(left)}.`;
    return { ...out, empty: why };
  }

  // Sizing, once per message.
  const sizeWarnings: string[] = [];
  const sized = signals.map((s, i) => size(s, i, sizeWarnings));
  out.warnings.push(...sizeWarnings);
  const rates = signals.flatMap((s) => (s.rateHz !== undefined && !s.onChange ? [s.rateHz] : []));
  const fastest = rates.length ? Math.max(...rates) : FALLBACK_RATE_HZ;
  if (!rates.length) out.warnings.push(`No signal in ${m.name} states an update rate, so ${hz(FALLBACK_RATE_HZ)} is used. Set rates in Signals.`);

  const newId = nextIds(p);
  for (const { bus, reach } of chosen) {
    const replaces = replace ? existingOn(bus.name) : [];
    const id = replaces[0] ?? newId();
    const warnings: string[] = [];
    // On this bus, a signal that must be sent faster to meet its latency limit packs as if it needed that rate.
    const faster = overrides[bus.name] ?? {};
    const sizedHere = sized.map((z) => (faster[z.signal.id] ? { ...z, signal: { ...z.signal, rateHz: faster[z.signal.id], onChange: false } } : z));
    const fastestHere = Math.max(fastest, ...Object.values(faster));
    const built =
      bus.protocol === 'ARINC 429'
        ? buildA429(p, bus, id, sizedHere, fastestHere, replaces, warnings)
        : bus.protocol === 'Ethernet'
          ? buildEthernet(bus, id, sizedHere, fastestHere, warnings)
          : buildBitPacked(m, bus, id, sizedHere, fastestHere, warnings);
    out.warnings.push(...warnings);
    const index = chosen.findIndex((c) => c.bus === bus);
    const reason =
      `${bus.name} reaches ${list(reach)}` +
      (index === 0
        ? chosen.length === 1 && left.length === 0 ? (covered.size ? ', every subscriber not already served' : ', every subscriber') : ''
        : `, which ${list(chosen.slice(0, index).map((c) => c.bus.name))} ${index === 1 ? 'does' : 'do'} not`) +
      '. ' +
      (replaces.length ? `Replaces ${list(replaces)}.` : 'New realization.');
    numberFrames(p, id, built.frames.map((f) => f.frame));
    const realization: Realization = {
      id,
      messageId: m.id,
      bus: bus.name,
      title: built.title,
      rateNote: built.rateNote,
      frames: built.frames.map((f) => f.frame),
    };
    // One frame put in place of one frame is still the same frame on the bus, so it keeps its ID.
    const was = p.realizations.find((r) => r.id === replaces[0]);
    if (was?.frames.length === 1 && realization.frames.length === 1 && was.frames[0].address) realization.frames[0].address ??= was.frames[0].address;
    if (built.note) realization.note = built.note;
    const bitsUsed = built.frames.reduce((n, f) => n + f.bitsUsed, 0);
    const bitsTotal = built.frames.reduce((n, f) => n + f.bitsTotal, 0);
    out.realizations.push({
      realization, replaces, reason, frames: built.frames, bitsUsed, bitsSpare: bitsTotal - bitsUsed,
      load: { beforePct: 0, afterPct: 0, beforeText: '', afterText: '', over: false }, margins: [],
    });
  }

  // Evaluate against the project with the proposal applied.
  const after = applyAssignment(p, out);
  const paths = timingPaths(after);
  for (const pr of out.realizations) {
    const bus = busByName(p, pr.realization.bus)!;
    const before = busLoad(p, bus);
    const now = busLoad(after, busByName(after, bus.name)!);
    pr.load = { beforePct: before.pct, afterPct: now.pct, beforeText: before.text, afterText: now.text, over: now.over };
    if (bus.loadLimitPct !== undefined) pr.load.limitPct = bus.loadLimitPct;
    if (now.over) out.warnings.push(`${bus.name} load would be ${now.text}, over ${limitText(bus, now)}.`);
    else if (now.unassessed ?? now.understated) out.warnings.push(`${now.unassessed ?? now.understated}, so the load of ${bus.name} is not judged.`);
    const worst = new Map<string, SignalMargin>();
    for (const t of paths.filter((x) => x.realization.id === pr.realization.id)) {
      const prev = worst.get(t.signal.id);
      const { status, byEstimate, late, marginMs, knownMarginMs } = t;
      if (!prev || (knownMarginMs ?? -Infinity) < (prev.knownMarginMs ?? -Infinity)) worst.set(t.signal.id, { signalId: t.signal.id, name: t.signal.name, limitMs: t.limitMs, status, byEstimate, late, marginMs, knownMarginMs });
    }
    pr.margins = signals.flatMap((s) => (worst.has(s.id) ? [worst.get(s.id)!] : []));
    const stuck = pr.margins.filter((x) => x.status === 'overloaded');
    if (stuck.length) out.warnings.push(`${bus.name}: no limit can be put on the latency of ${list(stuck.map((x) => x.name))}, because the bus is overloaded.`);
    const late = pr.margins.filter((x) => x.late && x.knownMarginMs !== undefined);
    if (late.length) {
      out.warnings.push(
        `${bus.name}: ${list(late.map((x) => x.name))} can arrive past ${late.length === 1 ? 'its' : 'their'} latency limit (worst ${(-Math.min(...late.map((x) => x.knownMarginMs!))).toFixed(1)} ms late). Send faster or relax the limit.`,
      );
    }
  }
  return out;
}

/** A new project with the proposed realizations added, or put in place of the ones they replace. */
export function applyAssignment(p: Project, proposal: Proposal): Project {
  if (!proposal.realizations.length) return p;
  const replacedBy = new Map<string, Realization>();
  const drop = new Set<string>();
  const added: Realization[] = [];
  for (const pr of proposal.realizations) {
    if (pr.replaces.length) {
      replacedBy.set(pr.replaces[0], pr.realization);
      pr.replaces.slice(1).forEach((id) => drop.add(id));
    } else added.push(pr.realization);
  }
  const realizations = p.realizations.flatMap((r) => (drop.has(r.id) ? [] : [replacedBy.get(r.id) ?? r]));
  return { ...p, realizations: [...realizations, ...added] };
}

/** Buses a new, empty realization of this message can go on: the publisher transmits there and it is not on it yet. */
export function openBuses(p: Project, messageId: string): Bus[] {
  const m = messageById(p, messageId);
  if (!m) return [];
  const pubs = publishersOf(p, m);
  const pub = pubs.length === 1 ? p.devices.find((d) => d.id === pubs[0]) : undefined;
  if (!pub) return [];
  const taken = new Set(realizationsOf(p, messageId).map((r) => r.bus));
  return p.buses.filter((b) => canCarry(b) && !taken.has(b.name) && canTransmit(p, pub, b.name));
}

/** An empty realization: one frame at the given rate, no layout yet. */
export function emptyRealization(p: Project, messageId: string, bus: string, rateHz: number): Realization {
  const id = nextIds(p)();
  const a429 = busByName(p, bus)?.protocol === 'ARINC 429';
  return { id, messageId, bus, title: `${bus} · transmitted at ${hz(rateHz)} · no layout yet · ${id}`, frames: [{ id: `${id}-F1`, rateHz, ...(a429 ? {} : { payloadBytes: 0 }) }] };
}
