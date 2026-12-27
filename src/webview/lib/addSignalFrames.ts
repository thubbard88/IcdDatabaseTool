import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from '../../core/model/types';
import { freshId, messageIdOf, readCodes, readNumber, signalIdOf, type Problem } from './addSignal';
import { checkRoutes, type RouteCheck, type Routed } from './addSignalRoutes';
import { codeUnit, makeTag, pascal, proposeAssignment, SIGNAL_COLORS, snake } from '../../core/autoAssign';
import { BNR_DATA_BITS, bnrFields } from '../../core/bnr';
import { byteOrderOf } from '../../core/byteOrder';
import { forReading, replaceTransmission, transmit } from '../../core/designEdits';
import { assess, boundsProblems, codeSpan, payloadLimit, rangeOfCodes, rangeShort, validCounts } from '../../core/encoding';
import { addressProblem, codeEntries, frameAddress, frameLabel, frameName, frameSignals, labelDoubt, realizationTitle } from '../../core/frames';
import { overlaps, position, usage } from '../../core/layout';
import { addressChange, addressesClash, addressWords, emptyLayout, orderOpen, packingStyle, payloadRule, valueOf, wholeWords } from '../../core/protocols';
import { A429_DATA } from '../../core/protocols/arinc429';
import { bitLayout } from '../../core/protocols/read';
import { usedIds } from '../../core/usedIds';
import { busByName, list, messageById, realizationsOf, realizationsOn, signalById } from '../../core/routing';

/** Step 4: where the signal sits on each bus, and how it is encoded. */

export const RAW_TYPES = ['u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64', 'float', 'double'] as const;
export type RawType = (typeof RAW_TYPES)[number];
export const RAW_LABEL: Record<RawType, string> = {
  u8: 'Unsigned 8-bit', u16: 'Unsigned 16-bit', u32: 'Unsigned 32-bit', u64: 'Unsigned 64-bit',
  i8: 'Signed 8-bit', i16: 'Signed 16-bit', i32: 'Signed 32-bit', i64: 'Signed 64-bit', float: 'Float, 32-bit', double: 'Float, 64-bit',
};
const isFloat = (raw: string) => raw === 'float' || raw === 'double';

/** One field on one bus, as typed. `start` and `width` are in the units of the layout. */
export interface Assignment {
  bus: string;
  realizationId: string;
  frameId: string;
  /** False when the signal goes into a frame that exists. */
  newFrame: boolean;
  /** ARINC 429 label, in octal. */
  label: string;
  address: string;
  rateHz: string;
  payloadBytes: string;
  raw: RawType;
  start: string;
  width: string;
  scale: string;
  offset: string;
  invalid: string;
  reserved: string;
  byteOrder: '' | 'little' | 'big';
  /** encodingBasis of the signal the encoding was proposed for. */
  basis: string;
  /** Evidence of the effect on other signals in the frame, when it was accepted. */
  accepted?: string;
}

export interface Draft extends Routed {
  assignments: Record<string, Assignment>;
  /** Only the definition is wanted: the draft that asked for it is about the message. */
  alone?: true;
  /** A scale that does not hold the range of its signal is taken all the same, as a person chose in the review of a supplier's workbook. Checks says it. */
  short?: true;
}

/** A place in the layout and an encoding, as typed. */
export type Placement = Pick<Assignment, 'raw' | 'start' | 'width' | 'scale' | 'offset'>;

/** What the auto-assignment made of a signal, to be edited. Without it, 32 bits from the start. */
export function placementOf(bus: Bus, s: Signal, layout?: Layout, field?: LayoutField): Placement {
  const code = field && codeEntries(field)[0];
  const bits = layout && field ? codeSpan(layout, field, code!).width : 32;
  const bnr = isBnr(bus, s);
  return {
    raw: (RAW_TYPES as readonly string[]).includes(code?.raw ?? '') ? (code!.raw as RawType) : 'u32',
    // The width of a BNR value counts its sign, which auto-assign draws as a field of its own.
    start: String(bnr ? BNR_END - bits : field?.start ?? 0), width: String(bnr ? bits : field?.len ?? bits), scale: bnr && code?.scale === undefined ? '' : String(code?.scale ?? 1), offset: String(code?.offset ?? 0),
  };
}

/** What an encoding rests on. When it changes, the encoding has to be looked at again. */
export const encodingBasis = (s: Signal | undefined) => JSON.stringify([s?.type, s?.min, s?.max, s?.resolution, s?.unit, s?.enumValues?.map((v) => v.value)]);

/** Whether signals go into ARINC 429 words, each with its own place for data. */
export const sendsWords = (bus: Bus | undefined) => packingStyle(bus) === 'words';
/** Whether a frame is called by its ID, as an ARINC 429 label is, and every frame has the same size. */
export const isNamed = (bus: Bus | undefined) => !!addressWords(bus).isName;
export const fixedBytes = (bus: Bus | undefined) => bus && valueOf(payloadRule(bus.protocol))?.fixed?.bytes;
/** A number on ARINC 429 is a BNR value: signed, against bit 28, and alone in its word. */
export const isBnr = (bus: Bus | undefined, s: Signal | undefined) => sendsWords(bus) && (s?.type === 'float' || s?.type === 'uint');
/** Bit 29, the sign, counted from zero. The value ends there whatever its width. */
const BNR_END = 29;

const inData = (start: number, len: number) => start >= A429_DATA.start && start + len <= A429_DATA.start + A429_DATA.bits;

const bitsPerUnit = (l: Pick<Layout, 'unit'>) => (l.unit === 'byte' ? 8 : 1);
/** Bits get the order the protocol draws them in. Whole bytes leave it open, so that it is chosen, and so does a protocol nobody has said how to draw. */
export function newLayout(bus: Bus, bytes: number, label: string, numeric: boolean): Layout {
  const drawn = valueOf(emptyLayout(bus, bytes, { address: label, numeric }));
  if (drawn?.unit === 'bit' && !orderOpen(bus)) return drawn;
  const { byteOrder: _order, bitNumbering: _numbering, ...open } = drawn ?? bitLayout(bytes);
  return open;
}

export interface FrameChoice {
  /** Frame.id; '' for a new frame. */
  id: string;
  label: string;
  realization?: Realization;
  frame?: Frame;
  /** Free bits. Undefined when the frame has no layout. */
  free?: number;
  /** Why the frame cannot take the signal. */
  blocked?: string;
}

/** Frames of the message on a bus. Frames of other messages are never offered, however much room they have. */
export function frameChoices(p: Project, messageId: string, busName: string, s?: Signal): FrameChoice[] {
  const bus = busByName(p, busName);
  return realizationsOf(p, messageId).filter((r) => r.bus === busName).flatMap((r) => r.frames.map((f): FrameChoice => {
    const name = [frameName(bus, f), frameAddress(bus, f) ?? 'ID not set'].filter(Boolean).join(', ');
    const at = { id: f.id, realization: r, frame: f, label: `${name || f.id} at ${f.rateHz} Hz` };
    if (!f.layout) return { ...at, blocked: 'It has no bit layout, so its free space is not known. Use a new frame, or auto-assign the message in Messages first.' };
    if (frameSignals(p, r, f).ambiguous) return { ...at, blocked: 'The data does not say which signals it carries.' };
    const doubt = labelDoubt(bus, f);
    if (doubt) return { ...at, blocked: doubt };
    if (isBnr(bus, s)) return { ...at, blocked: 'A number needs an ARINC 429 word of its own.' };
    return { ...at, free: usage(f.layout).spare * bitsPerUnit(f.layout) };
  }));
}

/** The next frame ID of a realization that was never given out before. */
export function nextFrameId(p: Project, realizationId: string): string {
  const used = usedIds(p);
  let n = 1;
  while (used.has(`${realizationId}-F${n}`)) n += 1;
  return `${realizationId}-F${n}`;
}

/** Puts the message's own realizations out of the way, so that only the new signal is sized and packed. */
function alone(p: Project, messageId: string, signalId: string): Project {
  const m = messageById(p, messageId)!;
  return forReading(p, { messages: p.messages.map((x) => (x === m ? { ...m, signalIds: [signalId] } : x)), realizations: p.realizations.map((r) => (r.messageId === messageId ? { ...r, messageId: '' } : r)) });
}

/**
 * A first assignment, to be edited: an existing frame of the message with room
 * and a sufficient rate, otherwise a new one sized by the auto-assignment.
 * `frameId` asks for one frame, or with '' for a new one. The frame ID on the
 * bus is left for the engineer to choose.
 */
export function proposeField(p: Project, d: Routed, busName: string, frameId?: string, taken: string[] = []): Assignment | undefined {
  const messageId = messageIdOf(d);
  const s = signalById(p, signalIdOf(d));
  const bus = busByName(p, busName);
  const m = messageById(p, messageId);
  if (!s || !bus || !m) return undefined;
  const got = proposeAssignment(alone(p, messageId, s.id), messageId, { buses: [busName] }).realizations[0]?.frames[0];
  const field = got?.layout.fields.find((f) => f.signalId === s.id);
  const code = field && codeEntries(field)[0];
  const here = realizationsOf(p, messageId).find((r) => r.bus === busName);
  const realizationId = here?.id ?? freshId(p, 'realizations', taken);
  const bits = field && got ? codeSpan(got.layout, field, code!).width : 32;
  const rate = Math.max(s.onChange ? 0 : s.rateHz ?? 0, got?.frame.rateHz ?? 0);
  const base: Assignment = {
    bus: busName, realizationId, frameId: nextFrameId(p, realizationId), newFrame: true,
    label: got?.frame.label && isNamed(bus) ? got.frame.label : '', address: '', rateHz: rate ? String(rate) : '',
    payloadBytes: String(fixedBytes(bus) ?? got?.frame.payloadBytes ?? Math.ceil(bits / 8)),
    ...placementOf(bus, s, got?.layout, field), invalid: '', reserved: '', byteOrder: got?.layout.byteOrder ?? '', basis: encodingBasis(s),
  };
  const fits = (c: FrameChoice) => {
    const l = c.frame!.layout!;
    const len = Math.ceil(bits / bitsPerUnit(l));
    return usage(l).gaps.find((g) => g.len >= len && (!sendsWords(bus) || inData(g.start, len)));
  };
  const choices = frameChoices(p, messageId, busName, s);
  const pick = frameId === '' ? undefined
    : frameId !== undefined ? choices.find((c) => c.id === frameId)
    : choices.find((c) => !c.blocked && c.frame!.rateHz >= rate && fits(c));
  if (!pick) return base;
  const f = pick.frame!;
  const l = f.layout;
  return {
    ...base, realizationId: pick.realization!.id, frameId: f.id, newFrame: false, label: frameLabel(bus, f) ?? '', address: f.address ?? '', rateHz: String(f.rateHz),
    payloadBytes: String(f.payloadBytes ?? (l ? Math.ceil((l.total * bitsPerUnit(l)) / 8) : '')), byteOrder: l?.byteOrder ?? '',
    start: String((l && fits(pick)?.start) ?? 0), width: String(l ? Math.ceil(bits / bitsPerUnit(l)) : bits),
  };
}

/** Adds a proposal for every bus that has none, and leaves what was entered alone. */
export function withProposals(base: Project, d: Draft, check: RouteCheck = checkRoutes(base, d)): Draft {
  const s = signalById(check.project, signalIdOf(d));
  let assignments = d.assignments;
  for (const bus of check.buses) {
    const own = assignments[bus];
    // An encoding for another type of signal has nothing in common with the one needed now.
    if (own && JSON.parse(own.basis)[0] === s?.type) continue;
    const made = proposeField(check.project, d, bus, own && !own.newFrame ? own.frameId : undefined, Object.values(assignments).map((a) => a.realizationId));
    if (made) assignments = { ...assignments, [bus]: own?.newFrame ? { ...made, address: own.address, rateHz: own.rateHz, label: own.label } : made };
  }
  return assignments === d.assignments ? d : { ...d, assignments };
}

/** Whether a layout leaves open how a value that spans bytes is sent. What is recorded is never changed here. */
export const asksOrder = (bus: Bus | undefined, l: Pick<Layout, 'unit' | 'byteOrder' | 'bitNumbering'>) =>
  !wholeWords(bus) && (!l.byteOrder || (l.unit === 'bit' && !l.bitNumbering));

/** The order, and with bits the numbering that goes with it. */
export const orderFor = (l: Layout, byteOrder: 'little' | 'big'): Pick<Layout, 'byteOrder' | 'bitNumbering'> => {
  const order = l.byteOrder ?? byteOrder;
  return { byteOrder: order, ...(l.unit === 'bit' ? { bitNumbering: l.bitNumbering ?? (order === 'little' ? 'lsb0' : 'msb0') } : {}) };
};

// ---------------------------------------------------------------------------
// Building

/** The parts of an assignment that say how a value is encoded. */
export type Encoded = Pick<Assignment, 'raw' | 'scale' | 'offset' | 'invalid' | 'reserved'>;

export function codeOf(s: Signal, a: Encoded, width: number, taken: Set<string>): CodeField {
  let name = snake(s.name) || 'signal';
  for (let n = 2; taken.has(name); n++) name = `${snake(s.name)}_${n}`;
  const [scale, offset] = [readNumber(a.scale), readNumber(a.offset)];
  const scaled = s.type === 'float' || s.type === 'uint';
  const reserved = readCodes(a.reserved) ?? [];
  const invalid = (readCodes(a.invalid) ?? []).flatMap((r) => (r.to - r.from < 256 ? Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i) : []));
  const whole = s.type === 'uint' && (scale ?? 1) === 1 && !offset;
  return {
    name, ...(s.unit ? { unit: codeUnit(s.unit) } : {}),
    value: s.type === 'bool' ? 'bool' : s.type === 'enum' ? pascal(s.name) : whole ? a.raw : a.raw === 'double' || width > 24 ? 'double' : 'float',
    raw: a.raw,
    ...(scaled && scale !== undefined && scale !== 1 ? { scale } : {}), ...(scaled && offset ? { offset } : {}),
    ...(invalid.length ? { invalid } : {}), ...(reserved.length ? { reserved } : {}),
  };
}

export function detailOf(s: Signal, l: Layout, a: Pick<Encoded, 'raw' | 'scale' | 'offset'>, at: { start: number; len: number }): string {
  const unit = s.unit ? ' ' + s.unit : '';
  const what = s.type === 'bool' ? '1 = true' : s.type === 'enum' ? (s.enumValues ?? []).filter((v) => !v.reserved).map((v) => `${v.value} ${v.name}`).join(', ')
    : isFloat(a.raw) ? `${a.raw === 'float' ? 'float32' : 'float64'}${unit ? ' ·' + unit : ''}`
    : `${a.raw.startsWith('u') ? 'unsigned' : 'signed'} · ${readNumber(a.scale) ?? 1}${unit}/LSB · offset ${String(readNumber(a.offset) ?? 0).replace('-', '−')}${unit}`;
  return `${position(l, at)} · ${what}`;
}

export interface Built {
  project: Project;
  realization: Realization;
  frame: Frame;
  field: LayoutField;
}

/** The project with the assignment made. Undefined when what it goes into is gone or its numbers cannot be read. */
export function buildAssignment(p: Project, d: Logical4, a: Assignment): Built | undefined {
  const s = signalById(p, signalIdOf(d));
  const m = messageById(p, messageIdOf(d));
  const bus = busByName(p, a.bus);
  const [start, len, rateHz, bytes] = [a.start, a.width, a.rateHz, a.payloadBytes].map(readNumber);
  const readable = (n: number | undefined): n is number => n !== undefined && !Number.isNaN(n);
  if (!s || !m || !bus || !readable(start) || !readable(len) || !readable(rateHz) || !readable(bytes)) return undefined;
  const old = p.realizations.find((r) => r.id === a.realizationId);
  const was = old?.frames.find((f) => f.id === a.frameId);
  if (a.newFrame ? !!was || (!!old && old.messageId !== m.id) : !was?.layout) return undefined;
  const named = isNamed(bus);
  const fixed = fixedBytes(bus) !== undefined;
  const given = named ? addressChange(bus, { id: '', rateHz: 0 }, a.label) : undefined;
  const label = given?.label ?? a.label.trim();
  const before = was?.layout ?? newLayout(bus, bytes, label, isBnr(bus, s));
  const units = (bytes * 8) / bitsPerUnit(before);
  // A longer payload adds spare room at the end; a shorter one is checked against the fields that are there.
  const total = !was || bytes !== was.payloadBytes ? units : before.total;
  const tags = new Set(before.fields.map((f) => f.tag));
  const names = new Set(before.fields.flatMap((f) => codeEntries(f).map((c) => c.name)));
  const color = SIGNAL_COLORS[before.fields.filter((f) => f.signalId).length % SIGNAL_COLORS.length];
  const bnr = isBnr(bus, s);
  const layout: Layout = { ...before, total, ...(asksOrder(bus, before) && a.byteOrder ? orderFor(before, a.byteOrder) : {}) };
  const word = bnr ? bnrFields(
    { tag: makeTag(s.name, new Set([...tags, 'PAD', 'SGN'])), name: s.name, color, signalId: s.id },
    codeOf(s, { ...a, invalid: '', reserved: '' }, len, names), { dataBits: len - 1, neededBits: len - 1, scale: readNumber(a.scale) || undefined }, s.unit, (s.min ?? -1) < 0,
  ) : undefined;
  const field: LayoutField = word?.find((f) => f.signalId) ?? {
    tag: makeTag(s.name, tags), name: s.name, start, len, color, detail: detailOf(s, layout, a, { start, len }), signalId: s.id,
    code: codeOf(s, a, len * bitsPerUnit(layout), names),
  };
  layout.fields = [...before.fields, ...(word ?? [field])].sort((x, y) => x.start - y.start);
  const address = named ? given?.address ?? label : a.address.trim();
  const second = !was && !!old?.frames.length;
  const frame: Frame = was
    ? { ...was, rateHz, ...(was.payloadBytes === undefined && fixed ? {} : { payloadBytes: bytes }), ...(address && !was.address && !named ? { address } : {}),
        signalIds: [...new Set([...frameSignals(p, old!, was).signalIds, s.id])], layout, ...(was.code ? { code: { ...was.code, bytes } } : { code: { bytes } }) }
    : {
        id: a.frameId, ...(named ? { label } : second ? { label: `Frame ${old!.frames.length + 1}` } : {}), ...(address ? { address } : {}), rateHz,
        ...(fixed ? {} : { payloadBytes: bytes }), signalIds: [s.id], layout,
        code: { ...(named ? { name: `Label_${label}` } : second ? { name: `${m.name}_F${old!.frames.length + 1}` } : {}), bytes },
      };
  const shell: Realization = old ?? { id: a.realizationId, messageId: m.id, bus: bus.name, title: '', frames: [] };
  let realization: Realization = { ...shell, frames: was ? shell.frames.map((f) => (f === was ? frame : f)) : [...shell.frames, frame] };
  if (!old) realization = { ...realization, title: realizationTitle(p, realization) };
  return { project: old ? replaceTransmission(p, old, 'definition', realization) : transmit(p, realization), realization, frame, field };
}
type Logical4 = Pick<Draft, 'ids' | 'signal' | 'message'>;

/** The whole candidate: hardware, logical layer and every field that can be placed. */
export function candidateOf(base: Project, d: Draft, check: RouteCheck = checkRoutes(base, d)): Project {
  return check.buses.reduce((p, bus) => (d.assignments[bus] && buildAssignment(p, d, d.assignments[bus])?.project) || p, check.project);
}

// ---------------------------------------------------------------------------
// Checking

export interface Shared {
  /** Other signals in the frame. */
  signals: string[];
  /** What about the frame would change for them. */
  changes: string[];
  evidence: string;
}

/** What a change to an existing frame means for the signals already in it. Undefined when nothing of theirs changes. */
export function sharedEffect(p: Project, a: Assignment): Shared | undefined {
  if (a.newFrame) return undefined;
  const r = p.realizations.find((x) => x.id === a.realizationId);
  const f = r?.frames.find((x) => x.id === a.frameId);
  if (!r || !f) return undefined;
  const signals = frameSignals(p, r, f).signalIds.map((id) => signalById(p, id)?.name ?? id);
  const [rate, bytes] = [readNumber(a.rateHz), readNumber(a.payloadBytes)];
  const changes = [
    ...(rate !== undefined && rate !== f.rateHz ? [`Rate ${f.rateHz} Hz becomes ${rate} Hz.`] : []),
    ...(bytes !== undefined && f.payloadBytes !== undefined && bytes !== f.payloadBytes ? [`Payload ${f.payloadBytes} bytes becomes ${bytes} bytes.`] : []),
    ...(f.layout && asksOrder(busByName(p, a.bus), f.layout) && a.byteOrder ? [`Its byte order, not recorded so far, becomes ${a.byteOrder}-endian.`] : []),
    ...(!f.address && a.address.trim() && !isNamed(busByName(p, a.bus)) ? [`The ${addressWords(busByName(p, a.bus)).noun}, not set so far, becomes ${a.address.trim()}.`] : []),
  ];
  return signals.length && changes.length ? { signals, changes, evidence: JSON.stringify([f.id, signals, changes]) } : undefined;
}

/** Counts the field can hold that nothing has been said about. */
export function spareCodes(s: Signal, a: Assignment, bits: number): { from: number; to: number } | undefined {
  if (isFloat(a.raw) || !a.raw.startsWith('u') || bits > 32 || (s.type !== 'float' && s.type !== 'uint')) return undefined;
  const ok = validCounts(s, { name: '', value: '', raw: a.raw, scale: readNumber(a.scale), offset: readNumber(a.offset) });
  const top = 2 ** Math.min(bits, Number(a.raw.slice(1))) - 1;
  return ok && ok.from === 0 && ok.to < top ? { from: ok.to + 1, to: top } : undefined;
}

export function assignmentProblems(p: Project, d: Draft, a: Assignment): Problem[] {
  const out: Problem[] = [];
  const add = (field: keyof Assignment, text: string) => void out.push({ field: `${a.bus}-${field}`, text });
  const s = signalById(p, signalIdOf(d));
  const bus = busByName(p, a.bus);
  if (!s || !bus) return [{ text: `${a.bus} or the signal is no longer in the project.` }];
  const old = p.realizations.find((r) => r.id === a.realizationId);
  const was = old?.frames.find((f) => f.id === a.frameId);
  const words = sendsWords(bus);
  if (a.newFrame && (was || (old && old.messageId !== messageIdOf(d)))) add('frameId', `The ID ${a.frameId} is taken now. Choose the frame again.`);
  if (!a.newFrame && !was) add('frameId', `Frame ${a.frameId} is no longer in the project. Choose another frame.`);
  const bnr = isBnr(bus, s);
  if (bnr && !a.newFrame) add('frameId', 'A number needs an ARINC 429 word of its own. Use a new frame.');
  if (!a.newFrame && was && !was.layout) add('frameId', 'This frame has no bit layout, so its free space is not known. Use a new frame, or auto-assign the message in Messages first.');

  const read = (field: 'rateHz' | 'payloadBytes' | 'start' | 'width' | 'scale' | 'offset', label: string, whole = false) => {
    const n = readNumber(a[field]);
    if (n === undefined || Number.isNaN(n)) { add(field, `Enter ${label}.`); return undefined; }
    if (whole && !Number.isInteger(n)) { add(field, `${label[0].toUpperCase() + label.slice(1)} must be a whole number.`); return undefined; }
    return n;
  };
  const rate = read('rateHz', 'the transmit rate');
  const bytes = read('payloadBytes', 'the payload size', true);
  const start = read('start', 'the first position', true);
  const len = read('width', 'the width', true);
  const scaled = s.type === 'float' || s.type === 'uint';
  const scale = scaled ? read('scale', 'the scale') : 1;
  if (scaled && !bnr) read('offset', 'the offset');
  if (scale === 0) add('scale', 'A scale of zero turns every count into the same value.');

  const known = isNamed(bus) ? addressChange(bus, { id: '', rateHz: 0 }, a.label) : undefined;
  const text = isNamed(bus) ? known?.address ?? a.label.trim() : a.address.trim();
  const where = isNamed(bus) ? 'label' : 'address';
  const bad = addressProblem(bus, text);
  if (bad) add(where, bad);
  else {
    const twin = realizationsOn(p, bus.name).flatMap((r) => r.frames.map((f) => ({ r, f }))).find(({ f }) => f.id !== a.frameId && addressesClash(bus, frameAddress(bus, f) ?? '', text));
    if (twin) add(where, `${known?.label ? `${addressWords(bus).title} ${known.label}` : text} is already used by ${messageById(p, twin.r.messageId)?.name ?? twin.r.id} on ${bus.name}. Choose another.`);
  }

  if (rate !== undefined) {
    if (!(rate > 0)) add('rateHz', 'The transmit rate must be above zero.');
    else {
      const slow = [s, ...(was && old ? frameSignals(p, old, was).signalIds.flatMap((id) => signalById(p, id) ?? []) : [])].filter((x) => !x.onChange && x.rateHz && rate < x.rateHz);
      if (slow.length) add('rateHz', `${rate} Hz is slower than ${slow[0].name} needs. Send at ${Math.max(...slow.map((x) => x.rateHz!))} Hz or faster.`);
    }
  }
  const limit = payloadLimit(bus);
  if (bytes !== undefined && limit && bytes > limit.bytes) add('payloadBytes', `${bytes} bytes is more than ${limit.why} carries. Use ${limit.bytes} or fewer.`);
  else if (bytes !== undefined && bytes < 1) add('payloadBytes', 'The payload must be at least one byte.');

  if (bnr && len !== undefined && (len < 2 || len > BNR_DATA_BITS + 1)) {
    add('width', `An ARINC 429 number has a sign and 1 to ${BNR_DATA_BITS} data bits, so its width is 2 to ${BNR_DATA_BITS + 1}.${len > BNR_DATA_BITS ? ' Coarsen the scale, or use another bus.' : ''}`);
    return out;
  }
  if (bnr && scale !== undefined && scale < 0) add('scale', 'The scale of a BNR value must be above zero.');
  const codes = ([['invalid', 'invalid codes'], ['reserved', 'reserved codes']] as const).map(([field, label]) => {
    const got = readCodes(a[field]);
    if (!got) add(field, `The ${label} are not understood. Write them like 255 or 251-254.`);
    else if (got.length && isFloat(a.raw)) add(field, 'Codes for a floating-point value are not supported. Use an integer raw type, or send validity as its own signal.');
    return got ?? [];
  });
  if (s.type === 'enum' && isFloat(a.raw)) add('raw', 'An enumeration needs an integer raw type.');
  if (s.type === 'bool' && a.raw !== 'u8') add('raw', 'A Boolean is sent as an unsigned 8-bit value or a part of one.');

  const made = buildAssignment(p, d, a);
  if (!made || start === undefined || len === undefined) return out;
  const { layout } = made.frame;
  const l = layout!;
  const bits = len * bitsPerUnit(l);
  // Where falling short of the range is taken, the rest is judged over the part of the range that the field reaches.
  const reach = d.short ? rangeShort(s, l, made.field, codeEntries(made.field)[0]) : undefined;
  const within = (x: number) => Math.min(Math.max(x, reach!.min), reach!.max);
  const judged = reach ? { ...s, min: within(s.min!), max: within(s.max!) } : s;
  if (bnr) {
    const verdict = assess(judged, l, made.field, codeEntries(made.field)[0]);
    if (verdict.status === 'fails') for (const why of verdict.reasons) add(/steps/.test(why) ? 'scale' : 'width', `The encoding does not work: ${why}.`);
    return out;
  }
  if (start < 0) add('start', 'The first position cannot be negative.');
  else if (len <= 0) add('width', 'The width must be above zero.');
  else if (start + len > l.total) add('width', `The field ends at ${l.unit} ${start + len - 1 + l.origin}, past the last one, ${l.total - 1 + l.origin}. Move it, narrow it, or make the payload longer.`);
  if (words && start >= 0 && !inData(start, len)) add('start', 'An ARINC 429 value belongs in bits 11 to 29. The other bits are the label, source, status and parity.');
  for (const [x, y] of overlaps(l).filter((pair) => pair.includes(made.field) && !(words && pair.some((z) => !z.signalId)))) {
    const other = x === made.field ? y : x;
    add('start', `It overlaps ${other.name} at ${position(l, other)}. ${other.name} is not moved. Choose free ${l.unit}s or another frame.`);
  }
  const size = a.raw === 'float' ? 32 : a.raw === 'double' ? 64 : Number(a.raw.slice(1));
  if (isFloat(a.raw) ? bits !== size : bits > size) add('width', isFloat(a.raw) ? `${RAW_LABEL[a.raw]} needs exactly ${size} bits; the field has ${bits}.` : `${bits} bits do not fit the raw type ${RAW_LABEL[a.raw].toLowerCase()}. Choose a wider raw type.`);
  else if (len > 0) {
    const verdict = assess(judged, l, made.field, codeEntries(made.field)[0]);
    if (verdict.status === 'fails') for (const why of verdict.reasons) add(/^count/.test(why) ? 'invalid' : /steps/.test(why) ? 'scale' : 'width', `The encoding does not work: ${why}.`);
    if (!isFloat(a.raw) && bits <= 53) {
      const lo = a.raw.startsWith('i') ? -(2 ** (bits - 1)) : 0;
      const hi = a.raw.startsWith('i') ? 2 ** (bits - 1) - 1 : 2 ** bits - 1;
      codes.forEach((set, i) => set.filter((r) => r.from < lo || r.to > hi).forEach((r) => add(i ? 'reserved' : 'invalid', `Code ${rangeOfCodes(r)} is outside ${lo} to ${hi}, which is all the field can hold.`)));
    }
    const both = codes[0].filter((x) => codes[1].some((y) => x.from <= y.to && y.from <= x.to));
    if (both.length) add('reserved', `Code ${list(both.map(rangeOfCodes))} is set as both invalid and reserved.`);
  }
  const order = byteOrderOf(bus, l, made.field, codeEntries(made.field)[0]);
  if (order?.state === 'conflict') add('byteOrder', 'The byte order of this frame does not agree with how its bits are numbered. Keep the value inside one byte, or use a new frame.');
  else if (order && order.state !== 'known') add('byteOrder', 'Choose the byte order. A value that spans bytes cannot be read without it.');
  // Whatever is left concerns the frame as a whole, for example a length that CAN FD does not have.
  if (!out.length) for (const x of boundsProblems(bus, made.frame)) out.push({ field: `${a.bus}-payloadBytes`, text: x });
  const effect = sharedEffect(p, a);
  if (effect && a.accepted !== effect.evidence) add('accepted', `Confirm the change to a frame that also carries ${list(effect.signals)}, or use a new frame.`);
  return out;
}

export function framesProblems(base: Project, d: Draft, check: RouteCheck = checkRoutes(base, d)): Problem[] {
  return check.buses.flatMap((bus) => (d.assignments[bus] ? assignmentProblems(check.project, d, d.assignments[bus]) : [{ field: `${bus}-frameId`, text: `Assign the signal on ${bus}.` }]));
}
