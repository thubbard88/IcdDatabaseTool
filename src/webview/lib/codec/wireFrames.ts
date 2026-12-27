import type { Bus, CodeField, CodeRange, Frame, Layout, LayoutField, Project, Signal } from '../../../core/model/types';
import { byteOrderOf } from '../byteOrder';
import { namedEnum } from '../codeEnums';
import { generateHeader, isBasicType, type Definition } from '../codegen';
import { codeSpan, layoutBits, validCounts } from '../encoding';
import { codeEntries, frameAddress } from '../frames';
import { payloadLimit, payloadProblem, withBusTypes } from '../../../core/protocols';
import { extendedFrame } from '../../../core/protocols/can';
import { parseAddress, textOf } from '../../../core/protocols/read';
import { busByName, signalById } from '../routing';

/**
 * What the frames of a bus are on the wire, free of how a layout happens to be written down. Everything that turns
 * values into bytes, or describes them to another tool, is made from this. The rules are in docs/wire-codecs.md.
 */

export interface WireField {
  /** In code. */
  name: string;
  /** In the layout. */
  title: string;
  signalId?: string;
  unit?: string;
  /**
   * Position of each bit of the value, least significant first. On CAN, position p is bit p % 8 of byte p / 8, and bit 0
   * of a byte is its least significant. In an ARINC 429 word, position p is bit p + 1.
   */
  bits: number[];
  /** Set on a value that spans bytes. */
  order?: 'little' | 'big';
  raw: { kind: 'unsigned' | 'signed' | 'float'; /** u8 to i64, float or double. */ type: string };
  value: { kind: 'integer' | 'real' | 'bool' | 'enum'; /** As in the layout; the name of the enumeration for one. */ type: string };
  /** Engineering value = count × scale + offset. */
  scale: number;
  offset: number;
  /** First and last count for the functional range of the signal. */
  range?: CodeRange;
  /** The same for a raw float, as raw values. */
  limits?: { min: number; max: number };
  /** Every count that has a meaning, where not all of them do. */
  values?: { count: number; name: string }[];
  invalid: number[];
  reserved: CodeRange[];
}

export interface WireFrame {
  frameId: string;
  messageId: string;
  name: string;
  title: string;
  /** For a comment. */
  icdId: string;
  protocol: 'CAN' | 'CAN FD' | 'ARINC 429';
  /** Frame ID or label, as a number. */
  address: number;
  /** On CAN: whether the ID has 29 bits. */
  extended?: boolean;
  bytes: number;
  rateHz: number;
  fields: WireField[];
  /** Other words with the same label, told apart by their SDI, which no decoder looks at. */
  shares?: string[];
  /** In an ARINC 429 word: where the bits of the label are, least significant first. */
  label?: number[];
  parity?: { bit: number; kind: 'odd' | 'even' };
  /** Sent as 0, and not looked at when received. */
  unused: number[];
}

export interface WireBus {
  bus: string;
  protocol: string;
  frames: WireFrame[];
  /** Frames of the design that cannot be described, with the reasons. Examples are not part of the design. */
  refused: { frameId: string; messageId: string; title: string; reasons: string[] }[];
  /** What is wrong with the bus as a whole. */
  problems: string[];
}

export const WIRE_PROTOCOLS = ['CAN', 'CAN FD', 'ARINC 429'] as const;
export const hasWireFrames = (bus: Pick<Bus, 'protocol'>) => WIRE_PROTOCOLS.some((x) => x === bus.protocol);

const LABEL_BITS = 8;
const PARITY_AT = 31;
/** Widest count that a double holds exactly. */
const EXACT_BITS = 53;
const FLOAT_MAX = 3.4028234663852886e38;

const INTEGER = /^([ui])(8|16|32|64)$/;
const limitsOf = (signed: boolean, bits: number): Counts => (signed ? { from: -(2n ** BigInt(bits - 1)), to: 2n ** BigInt(bits - 1) - 1n } : { from: 0n, to: 2n ** BigInt(bits) - 1n });

export interface Counts { from: bigint; to: bigint }
/** What an integer type can hold. */
export function typeCounts(type: string): Counts {
  const [, sign, bits] = INTEGER.exec(type)!;
  return limitsOf(sign === 'i', Number(bits));
}
/** What the bits of a field can hold. */
export const bitCounts = (f: WireField): Counts => limitsOf(f.raw.kind === 'signed', f.bits.length);
/** The counts that may be sent. */
export const rangeCounts = (f: WireField): Counts => (f.range ? { from: BigInt(f.range.from), to: BigInt(f.range.to) } : bitCounts(f));
/** Whether the engineering value is the count itself. */
export const isPlain = (f: Pick<WireField, 'scale' | 'offset'>) => f.scale === 1 && f.offset === 0;
/** Whether a count can say that there is no value. */
export const mayBeInvalid = (f: WireField) => f.invalid.length + f.reserved.length > 0;

export const wireFrames = (p: Project, busName: string): WireBus => withBusTypes(p.busTypes, () => framesOf(p, busName));

function framesOf(p: Project, busName: string): WireBus {
  const bus = busByName(p, busName);
  const out: WireBus = { bus: busName, protocol: bus?.protocol ?? '', frames: [], refused: [], problems: [] };
  if (!bus) return { ...out, problems: [`There is no bus ${busName}.`] };
  if (!hasWireFrames(bus)) return { ...out, problems: [`Wire codecs are made for CAN, CAN FD and ARINC 429. ${busName} is ${bus.protocol}.`] };

  // The header already decides which frames are complete, and what they are called.
  const header = generateHeader(p, busName, 'c', 'values');
  out.problems.push(...header.problems);
  const has = (d: Definition) => d.state === 'included' || d.state === 'draft';
  const shown = header.definitions.filter(has);
  for (const d of header.definitions.filter((x) => !x.example)) {
    const frame = p.realizations.flatMap((r) => r.frames).find((f) => f.id === d.frameId)!;
    const made = has(d) ? header.context.messages[shown.indexOf(d)] : undefined;
    const reasons = [...d.notes];
    const wire = frame.layout && describe(p, bus, frame, frame.layout, reasons);
    if (!wire || !made || reasons.length) out.refused.push({ frameId: d.frameId, messageId: d.messageId, title: d.title, reasons: [...new Set(reasons)] });
    else out.frames.push({ frameId: d.frameId, messageId: d.messageId, name: made.name, title: d.title, icdId: made.icd_id, rateHz: frame.rateHz, ...wire, ...(made.shares.length ? { shares: made.shares } : {}) });
  }
  return out;
}

type Described = Pick<WireFrame, 'protocol' | 'address' | 'extended' | 'bytes' | 'fields' | 'label' | 'parity' | 'unused'>;

/** Adds to `why` whatever keeps the frame from being described. The result only counts when there is nothing. */
function describe(p: Project, bus: Bus, f: Frame, l: Layout, why: string[]): Described {
  const word = bus.protocol === 'ARINC 429';
  const bytes = word ? 4 : f.payloadBytes ?? 0;
  if (!word && f.payloadBytes === undefined) why.push('The size of the payload is not set.');
  const size = payloadProblem(bus, f.payloadBytes);
  if (size) why.push(size);
  const limit = payloadLimit(bus);
  if (limit.status !== 'known') why.push(limit.reason);
  if (word && layoutBits(l) !== 32) why.push(`The layout has ${layoutBits(l)} bits, but a word has 32.`);

  /** Position → what has it. */
  const owner = new Map<number, string>();
  const take = (bits: number[], name: string) => {
    const other = bits.map((b) => owner.get(b)).find((x) => x !== undefined);
    if (other !== undefined) why.push(`${other} and ${name} use the same bit.`);
    if (bits.some((b) => !(b >= 0 && b < bytes * 8))) why.push(`${name} is outside the ${bytes} bytes that one frame carries.`);
    bits.forEach((b) => owner.set(b, name));
  };

  const coded = l.fields.flatMap((x) => codeEntries(x).map((c) => ({ x, c, ...codeSpan(l, x, c) })));
  const fields = coded.flatMap(({ x, c, start, width }) => {
    // Bounds that make no sense are among the reasons already.
    if (!Number.isInteger(start) || !Number.isInteger(width) || start < 0 || width <= 0 || width > 64) { why.push(`${x.name} has ${width} bits from bit ${start}. A value has 1 to 64.`); return []; }
    const place = word ? { bits: run(start, width) } : placeOf(bus, l, x, c, start, width);
    if ('open' in place) { why.push(place.open); return []; }
    take(place.bits, x.name);
    return fieldOf(p, x, c, place, why) ?? [];
  });

  let label: number[] | undefined;
  let parity: WireFrame['parity'];
  for (const x of l.fields.filter((y) => !codeEntries(y).length)) {
    const { start, width } = codeSpan(l, x, { name: '', value: '', raw: '' });
    // Drawn on its own, but read as the top bit of the number below it.
    if (width === 1 && coded.some((y) => /^i/.test(y.c.raw) && y.start + y.width - 1 === start && y.width > 1)) continue;
    if (word && start === 0 && width === LABEL_BITS) take(label = run(0, LABEL_BITS).reverse(), x.name);
    else if (word && start === PARITY_AT && width === 1) {
      const kind = /^\s*(odd|even)\s*$/i.exec(textOf(bus, 'Parity') ?? '')?.[1].toLowerCase() as 'odd' | 'even' | undefined;
      if (!kind) why.push(`Parity of ${bus.name} is not set to Odd or Even.`);
      take([PARITY_AT], x.name);
      parity = { bit: PARITY_AT, kind: kind ?? 'odd' };
    } else if (word && x.tag === 'PAD' && !x.signalId) continue;
    else why.push(`${x.name} has no code entry, so what is sent there is not known.`);
  }
  if (word && !label) why.push('The layout has no label in bits 1 to 8.');
  if (word && !parity) why.push('The layout has no parity in bit 32.');

  const extended = word ? undefined : extendedFrame(bus, f);
  if (!word && extended === undefined) why.push(`Identifier length of ${bus.name} cannot be read.`);
  return {
    protocol: bus.protocol as WireFrame['protocol'], address: parseAddress(frameAddress(bus, f)) ?? -1, ...(extended === undefined ? {} : { extended }), bytes, fields,
    ...(label ? { label } : {}), ...(parity ? { parity } : {}), unused: run(0, bytes * 8).filter((b) => !owner.has(b)),
  };
}

const run = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);

/** Where the bits of a value are in the bytes of a frame, or what is not recorded about it. */
function placeOf(bus: Bus, l: Layout, x: LayoutField, c: CodeField, start: number, width: number): { bits: number[]; order?: 'little' | 'big' } | { open: string } {
  const o = byteOrderOf(bus, l, x, c);
  if (o?.state === 'no-order') return { open: `No byte order is recorded for ${x.name}.` };
  if (o?.state === 'conflict') return { open: `The byte order does not agree with how bits are numbered, so the place of ${x.name} is not settled.` };
  const order = o?.state === 'known' ? { order: o.order } : {};
  if (start % 8 === 0 && width % 8 === 0) {
    const n = width / 8;
    return { ...order, bits: run(0, n).flatMap((k) => run(start + 8 * (o?.state === 'known' && o.order === 'big' ? n - 1 - k : k), 8)) };
  }
  if (!l.bitNumbering) return { open: `How bits are numbered in a byte is not recorded for ${x.name}.` };
  const counted = run(start, width);
  return { ...order, bits: l.bitNumbering === 'lsb0' ? counted : counted.reverse().map((n) => n - (n % 8) + 7 - (n % 8)) };
}

function fieldOf(p: Project, x: LayoutField, c: CodeField, place: { bits: number[]; order?: 'little' | 'big' }, why: string[]): WireField | undefined {
  const no = (text: string) => { why.push(`${x.name}: ${text}.`); return undefined; };
  const width = place.bits.length;
  const signalId = c.signalId ?? x.signalId;
  const own = signalId === undefined ? undefined : signalById(p, signalId);
  const { scale = 1, offset = 0 } = c;
  if (!Number.isFinite(scale) || scale === 0 || !Number.isFinite(offset)) return no(`scale ${scale} and offset ${offset} cannot be used`);

  const int = INTEGER.exec(c.raw);
  if (!int && !(c.raw === 'float' && width === 32) && !(c.raw === 'double' && width === 64)) return no(`raw type ${c.raw} on ${width} bits is not supported`);
  if (int && width > Number(int[2])) return no(`it has ${width} bits, more than its raw type ${c.raw} holds`);
  const f: WireField = {
    name: c.name, title: x.name, ...(signalId === undefined ? {} : { signalId }), ...(c.unit ? { unit: c.unit } : {}), ...place,
    raw: { kind: !int ? 'float' : int[1] === 'i' ? 'signed' : 'unsigned', type: c.raw },
    value: { kind: INTEGER.test(c.value) ? 'integer' : c.value === 'bool' ? 'bool' : isBasicType(c.value) ? 'real' : 'enum', type: c.value },
    scale, offset, invalid: [...(c.invalid ?? [])], reserved: (c.reserved ?? []).map((r) => ({ from: r.from, to: r.to })),
  };

  if (f.raw.kind === 'float') return floatOf(f, own, no);

  const can = bitCounts(f);
  const fits = (n: number) => Number.isSafeInteger(n) && BigInt(n) >= can.from && BigInt(n) <= can.to;
  // The type says whose values they are. A field that is typed as a number still carries those of its signal.
  const listed = f.value.kind === 'enum' ? namedEnum(p, c.value, signalId)?.signal : own?.type === 'enum' ? own : undefined;
  if (f.value.kind === 'enum' && !listed) return no(`type ${c.value} is not an enumeration in Signals`);
  if (listed) {
    f.values = (listed.enumValues ?? []).filter((v) => !v.reserved).map((v) => ({ count: v.value, name: v.name }));
    f.reserved.push(...(listed.enumValues ?? []).filter((v) => v.reserved).map((v) => ({ from: v.value, to: v.value })));
    if (!f.values.length) return no('its enumeration has no values');
  } else if (f.value.kind === 'bool') f.values = [{ count: 0, name: 'false' }, { count: 1, name: 'true' }];
  const odd = [...(f.values ?? []).map((v) => v.count), ...f.invalid, ...f.reserved.flatMap((r) => [r.from, r.to])].find((n) => !fits(n));
  if (odd !== undefined) return no(`count ${odd} does not fit its ${width} bits`);
  if (f.reserved.some((r) => r.from > r.to)) return no('a range of reserved counts ends before it starts');
  if (f.values) {
    if (!isPlain(f)) return no('a list of values cannot have a scale or an offset');
    if (f.value.kind === 'real') return no(`a list of values cannot be a ${c.value}`);
  }

  if (own && !f.values) {
    const range = validCounts(own, c);
    if (range && !(Number.isSafeInteger(range.from) && Number.isSafeInteger(range.to))) return no('its range has counts that cannot be held exactly');
    if (range && !(fits(range.from) && fits(range.to) && range.from <= range.to)) return no(`its range is counts ${range.from} to ${range.to}, which do not fit its ${width} bits`);
    if (range) f.range = range;
  }
  if (f.value.kind === 'bool' || f.value.kind === 'enum') return f;

  const whole = f.value.kind === 'integer';
  if (width > EXACT_BITS && !(whole && isPlain(f))) return no(`a value of ${width} bits is not held exactly by the arithmetic it needs. ${EXACT_BITS} is the most`);
  if (whole && !(Number.isInteger(scale) && Number.isInteger(offset))) return no(`its engineering type ${c.value} cannot hold steps of ${scale} from ${offset}`);
  const sent = f.values ? f.values.map((v) => BigInt(v.count)) : [rangeCounts(f).from, rangeCounts(f).to];
  if (whole) {
    const type = typeCounts(c.value);
    const ends = sent.map((n) => n * BigInt(scale) + BigInt(offset));
    if (ends.some((n) => n < type.from || n > type.to)) return no(`its engineering type ${c.value} cannot hold every value that can be sent`);
    if (!isPlain(f) && ends.some((n) => !Number.isSafeInteger(Number(n)))) return no('its values are too large to be worked out exactly');
  } else {
    const most = c.value === 'float' ? FLOAT_MAX : Number.MAX_VALUE;
    if (sent.some((n) => !(Math.abs(Number(n) * scale + offset) <= most) || !Number.isFinite(Number(n) * scale))) return no(`its engineering type ${c.value} cannot hold every value that can be sent`);
  }
  return f;
}

function floatOf(f: WireField, own: Signal | undefined, no: (text: string) => undefined): WireField | undefined {
  if (f.invalid.length || f.reserved.length) return no(`invalid and reserved counts are not supported on a raw ${f.raw.type}`);
  if (f.value.kind !== 'real' || (f.raw.type === 'double' && f.value.type === 'float')) return no(`its engineering type ${f.value.type} cannot hold a raw ${f.raw.type}`);
  if (own?.min === undefined || own.max === undefined) return f;
  // Either end may be given as the nearest float, which has to be accepted too.
  const raw = [own.min, own.max].flatMap((v) => [v, ...(f.value.type === 'float' ? [Math.fround(v)] : [])]).map((v) => (v - f.offset) / f.scale).map((v) => (f.raw.type === 'float' ? Math.fround(v) : v));
  if (raw.some((v) => !Number.isFinite(v))) return no(`its range does not fit a raw ${f.raw.type}`);
  return { ...f, limits: { min: Math.min(...raw), max: Math.max(...raw) } };
}
