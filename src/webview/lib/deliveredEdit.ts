import type { Bus, CodeField, Frame, Layout, LayoutField, Project, Realization, Signal } from '../../core/model/types';
import { asksOrder, codeOf, detailOf, isBnr, newLayout, orderFor, sendsWords, type RawType } from './addSignalFrames';
import { makeTag, SIGNAL_COLORS } from '../../core/autoAssign';
import { BNR_DATA_BITS, bnrFields, sizeBnr } from '../../core/bnr';
import { busLoad } from '../../core/busLoad';
import { byteOrderOf } from '../../core/byteOrder';
import { neededStep, plainNumber } from '../../core/delivered';
import { editTransmission, setFrame } from '../../core/designEdits';
import { assess, boundsProblems, codeSpan, payloadLimit, representable } from '../../core/encoding';
import { codeEntries, frameLabel, frameSignals, placeOf } from '../../core/frames';
import { overlaps, position, usage } from '../../core/layout';
import { isNumeric, readNumber } from '../../core/newSignal';
import { busByName, list, messageById, signalById } from '../../core/routing';

/**
 * Changing how a signal is sent in one frame: the rate, and the resolution with
 * the scaling, width and place that go with it. What the signal needs is never
 * touched here. A slower rate or a coarser step than needed is allowed, because
 * it can be a choice; an encoding that cannot hold the values is not.
 */

export type Format = 'unsigned' | 'signed' | 'float32' | 'float64';
export const FORMATS: { value: Format; label: string }[] = [
  { value: 'unsigned', label: 'Unsigned integer' }, { value: 'signed', label: 'Signed integer' }, { value: 'float32', label: 'Float, 32-bit' }, { value: 'float64', label: 'Float, 64-bit' },
];
export const isFloat = (f: Format) => f === 'float32' || f === 'float64';

/** What is typed, as text. Start and width are in the units of the layout, numbered as it numbers them. */
export interface SentDraft {
  rateHz: string;
  /** Asks for a place in the frame, for a signal that has none. */
  place: boolean;
  format: Format;
  step: string;
  offset: string;
  start: string;
  width: string;
  byteOrder: '' | 'little' | 'big';
}
export type SentProblems = Partial<Record<keyof SentDraft, string>>;

/** Which controls make sense for the signal in this frame. */
export interface SentShape {
  /** 'word' is a signed number in an ARINC 429 word: only its data bits can be chosen, never its place or format. */
  kind: 'number' | 'word' | 'values';
  unit: 'bit' | 'byte';
  placed: boolean;
  /** The frame has no layout yet, so placing the signal starts one. */
  startsLayout: boolean;
  /** Why only the resolution can be changed here. */
  locked?: string;
  asksOrder: boolean;
}

/** A change that would make it fit, offered and never made unasked. */
export interface Offer {
  label: string;
  patch: Partial<SentDraft>;
}

interface Here {
  r: Realization;
  f: Frame;
  bus: Bus;
  s: Signal;
  layout: Layout;
  field?: LayoutField;
  code?: CodeField;
  shape: SentShape;
}

const UNITS = { bit: 1, byte: 8 } as const;
/** End of the data bits of an ARINC 429 number, counted from zero. The sign follows. */
const WORD_END = 28;
const WORD_PARTS = ['PAD', 'SGN'];

function hereOf(p: Project, frameId: string, signalId: string): Here | undefined {
  const r = p.realizations.find((x) => x.frames.some((f) => f.id === frameId));
  const f = r?.frames.find((x) => x.id === frameId);
  const bus = r && busByName(p, r.bus);
  const s = signalById(p, signalId);
  if (!r || !f || !bus || !s) return undefined;
  const word = isBnr(bus, s);
  const layout = f.layout ?? newLayout(bus, f.payloadBytes ?? 0, frameLabel(bus, f) ?? '', isNumeric(s.type));
  const place = placeOf(f.layout, s.id);
  const field = place?.field;
  const code = place?.code;
  const own = field && codeSpan(layout, field, { name: '', value: '', raw: '' });
  const span = field && code && codeSpan(layout, field, code);
  const locked = !field ? undefined
    : codeEntries(field).length > 1 || (field.signalId !== undefined && field.signalId !== s.id) ? `${field.name} holds several values, so its bits are not moved or resized here.`
    : word ? (field.start + field.len === WORD_END ? undefined : 'This word is not laid out as a signed number ending at bit 29, so its bits are not moved or resized here.')
    : span && own && (span.start !== own.start || span.width !== own.width) ? 'Software reads only a part of this field, so its bits are not moved or resized here.' : undefined;
  return {
    r, f, bus, s, layout, field, code,
    shape: {
      kind: word ? 'word' : isNumeric(s.type) ? 'number' : 'values', unit: layout.unit, placed: !!field, startsLayout: !f.layout,
      ...(locked ? { locked } : {}), asksOrder: !f.layout && asksOrder(bus, layout),
    },
  };
}

export const shapeOf = (p: Project, frameId: string, signalId: string): SentShape | undefined => hereOf(p, frameId, signalId)?.shape;

/** Fewest bits that hold a range of counts. Undefined when no width does. */
function bitsFor(lo: number, hi: number, signed: boolean): number | undefined {
  const slack = 1e-6;
  if (!signed && lo < -slack) return undefined;
  for (let n = 1; n <= 64; n++) if (signed ? lo >= -(2 ** (n - 1)) - slack && hi <= 2 ** (n - 1) - 1 + slack : hi <= 2 ** n - 1 + slack) return n;
  return undefined;
}

const counts = (s: Signal, step: number, offset: number) => (s.min === undefined || s.max === undefined ? undefined : { lo: (s.min - offset) / step, hi: (s.max - offset) / step });

/** Free stretch for `len` units: where it is now when that still works, otherwise the first that does. */
function roomFor(l: Layout, others: LayoutField[], len: number, now: number | undefined, data: [number, number]): number | undefined {
  const gaps = usage({ ...l, fields: others }).gaps.map((g) => ({ start: Math.max(g.start, data[0]), end: Math.min(g.start + g.len, data[1]) }));
  if (now !== undefined && gaps.some((g) => now >= g.start && now + len <= g.end)) return now;
  return gaps.find((g) => g.end - g.start >= len)?.start;
}
/** Units a value may use: all of them, or the data bits of an ARINC 429 word. */
const dataUnits = (h: Here): [number, number] => (sendsWords(h.bus) ? [10, 29] : [0, h.layout.total]);

function firstDraft(h: Here): SentDraft {
  const { s, f, layout, field, code, shape } = h;
  const unit = UNITS[layout.unit];
  const base = { rateHz: String(f.rateHz), place: false, byteOrder: '' as const };
  if (field) {
    const format: Format = code?.raw === 'float' ? 'float32' : code?.raw === 'double' ? 'float64' : code?.raw.startsWith('i') ? 'signed' : 'unsigned';
    const start = codeSpan(layout, field, { name: '', value: '', raw: '' }).start / unit;
    return { ...base, format, step: code && !isFloat(format) ? String(code.scale ?? 1) : '', offset: String(code?.offset ?? 0), start: String(start + layout.origin), width: String(field.len) };
  }
  const step = neededStep(s) ?? (s.type === 'uint' ? 1 : undefined);
  const signed = shape.kind === 'word' || (s.type === 'float' && (s.min === undefined || s.min < 0));
  const c = step === undefined ? undefined : counts(s, step, 0);
  const bits = s.type === 'bool' ? 1 : s.type === 'enum' ? (s.enumValues?.length ? bitsFor(0, Math.max(...s.enumValues.map((v) => v.value)), false) ?? 8 : 8)
    : shape.kind === 'word' ? (c && step !== undefined ? Math.min(BNR_DATA_BITS, sizeBnr(s.min!, s.max!, step).dataBits) : BNR_DATA_BITS) : (c && bitsFor(c.lo, c.hi, signed)) ?? 16;
  const len = layout.unit === 'bit' ? bits : [1, 2, 4, 8].find((n) => n * 8 >= bits) ?? 8;
  const start = roomFor(layout, layout.fields, len, undefined, dataUnits(h)) ?? 0;
  return { ...base, format: signed ? 'signed' : 'unsigned', step: step === undefined ? '' : String(step), offset: '0', start: String(start + layout.origin), width: String(len) };
}

/** How the signal is sent now, or a first proposal for one that has no place in the frame. */
export function sentOf(p: Project, frameId: string, signalId: string): SentDraft | undefined {
  const h = hereOf(p, frameId, signalId);
  return h && firstDraft(h);
}

export interface SentEdit {
  /** The project with the change made, or as it was while something is wrong. */
  project: Project;
  problems: SentProblems;
  offers: Offer[];
  /** What else the change does, or leaves open. */
  notes: string[];
  /** What it breaks elsewhere. It can still be applied, and Checks goes on reporting it. */
  warnings: string[];
}

const RAW_BITS = [8, 16, 32, 64];
/** The raw type for a format. The one there is stays while it is wide enough. */
function rawFor(format: Format, bits: number, was: string | undefined): RawType {
  if (isFloat(format)) return format === 'float32' ? 'float' : 'double';
  const family = format === 'signed' ? 'i' : 'u';
  if (was?.startsWith(family) && Number(was.slice(1)) >= bits) return was as RawType;
  return `${family}${RAW_BITS.find((n) => n >= bits) ?? 64}` as RawType;
}

/** Works out a change without making it. */
export function editSent(p: Project, frameId: string, signalId: string, draft: SentDraft): SentEdit {
  const h = hereOf(p, frameId, signalId);
  if (!h) return { project: p, problems: {}, offers: [], notes: [], warnings: [] };
  const { r, f, bus, s, shape } = h;
  const was = firstDraft(h);
  const problems: SentProblems = {};
  const offers: Offer[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const change: Partial<Frame> = {};
  const differs = (k: keyof SentDraft) => String(draft[k]).trim() !== String(was[k]);

  if (differs('rateHz')) {
    const n = readNumber(draft.rateHz);
    if (n === undefined || !(n > 0)) problems.rateHz = 'Enter a rate in hertz, above zero.';
    else if (n !== f.rateHz) {
      change.rateHz = n;
      const others = frameSignals(p, r, f).signalIds.filter((id) => id !== s.id).flatMap((id) => signalById(p, id) ?? []);
      if (others.length) notes.push(`The rate belongs to the whole frame, so ${list(others.map((x) => x.name))} ${others.length === 1 ? 'is' : 'are'} sent at ${n} Hz too.`);
      for (const x of others) if (!x.onChange && x.rateHz && n < x.rateHz) warnings.push(`${x.name} would be sent at ${n} Hz, slower than the required ${x.rateHz} Hz.`);
    }
  }

  const keys = ['format', 'step', 'offset', 'start', 'width', 'byteOrder'] as const;
  if (shape.placed ? keys.some(differs) : draft.place) {
    const made = encode(h, draft, problems, offers, notes);
    if (made && !Object.keys(problems).length) {
      const bytes = f.code?.bytes ?? f.payloadBytes ?? made.total * UNITS[made.unit] / 8;
      const name = sendsWords(bus) ? frameLabel(bus, f) && `Label_${frameLabel(bus, f)}` : r.frames.length > 1 ? `${messageById(p, r.messageId)?.name ?? r.id}_F${r.frames.indexOf(f) + 1}` : undefined;
      const next: Frame = { ...f, layout: made, code: { ...(f.code ?? (name ? { name } : {})), bytes } };
      const before = boundsProblems(bus, f);
      const wrong = boundsProblems(bus, next).filter((x) => !before.includes(x));
      if (wrong.length) problems.width = wrong.join(' ');
      else Object.assign(change, { layout: next.layout, code: next.code });
    }
  }
  if (Object.keys(problems).length || !Object.keys(change).length) return { project: p, problems, offers, notes, warnings: [] };
  const { rateHz, ...shared } = change;
  const paced = rateHz === undefined ? p : setFrame(p, frameId, 'undecided', { rateHz });
  const q = Object.keys(shared).length ? setFrame(paced, frameId, 'definition', shared) : paced;
  // An example keeps a written note about its rate, which would now be wrong.
  const project = r.example && r.rateNote && rateHz !== undefined ? editTransmission(q, r.id, ({ rateNote: _old, ...rest }) => rest) : q;
  const load = r.example ? undefined : busLoad(project, bus);
  if (load?.over) warnings.push(`${bus.name} would be at ${load.text} of its capacity, over its ${load.ceilingPct}% limit.`);
  return { project, problems, offers, notes, warnings };
}

/** The layout with the signal encoded as asked. Undefined when a value cannot be read. */
function encode(h: Here, draft: SentDraft, problems: SentProblems, offers: Offer[], notes: string[]): Layout | undefined {
  const { s, bus, layout, field, code, shape } = h;
  const unit = UNITS[layout.unit];
  const names = layout.unit === 'bit' ? ['bit', 'bits'] : ['byte', 'bytes'];
  const float = shape.kind === 'number' && isFloat(draft.format);
  const scaled = shape.kind !== 'values' && !float;

  const step = scaled ? readNumber(draft.step) : 1;
  // A negative scale that is there already turns the value round. It is kept, but not offered.
  if (step === undefined || Number.isNaN(step) || (!(step > 0) && step !== code?.scale) || step === 0) problems.step = 'Enter the value of one count, above zero.';
  const offset = shape.kind === 'number' && !float ? readNumber(draft.offset) : 0;
  if (offset === undefined || Number.isNaN(offset)) problems.offset = 'Enter the value that a count of zero stands for.';
  const len = float ? (draft.format === 'float32' ? 32 : 64) / unit : shape.locked ? field!.len : readNumber(draft.width);
  if (!Number.isInteger(len) || len! < 1 || len! * unit > 64) problems.width = `Enter a whole number of ${names[1]}, from 1 to ${64 / unit}.`;
  else if (shape.kind === 'word' && !shape.locked && len! > BNR_DATA_BITS) problems.width = `An ARINC 429 word has ${BNR_DATA_BITS} data bits and a sign.`;
  const at = shape.kind === 'word' || shape.locked ? undefined : readNumber(draft.start);
  if (at !== undefined ? !Number.isInteger(at) || at < layout.origin : shape.kind !== 'word' && !shape.locked) problems.start = `Enter the first ${names[0]} as a whole number, ${layout.origin} or more.`;
  if (Object.keys(problems).some((k) => k !== 'rateHz')) return undefined;

  // Only the scaling of one entry changes: everything about its place stays.
  if (shape.locked) {
    const { scale: _s, offset: _o, ...rest } = code ?? { name: '', value: '', raw: '' };
    if (!code) { problems.step = 'This field has no code entry to scale.'; return undefined; }
    const next: CodeField = { ...rest, ...(step === 1 ? {} : { scale: step }), ...(offset ? { offset } : {}) };
    const changed = { ...field!, code: Array.isArray(field!.code) ? field!.code.map((c) => (c === code ? next : c)) : next };
    holdsRange(h, layout, changed, next, problems);
    notes.push(`The written description of ${field!.name} is not changed: ${field!.detail}.`);
    return { ...layout, fields: layout.fields.map((x) => (x === field ? changed : x)) };
  }

  const others = layout.fields.filter((x) => x !== field && !(shape.kind === 'word' && WORD_PARTS.includes(x.tag)));
  if (!shape.placed && layout.total === 0) { problems.place = 'This frame has no payload yet. Set its size under Frame settings first.'; return undefined; }
  const width = len! * unit;
  const raw = shape.kind === 'word' ? 'i32' : shape.kind === 'values' ? rawFor('unsigned', width, code?.raw) : rawFor(draft.format, width, code?.raw);
  const enc = { raw, scale: String(step), offset: String(offset), invalid: '', reserved: '' };
  const fresh = codeOf(s, enc, width, new Set(others.flatMap((x) => codeEntries(x).map((c) => c.name))));
  const { scale: _scale, offset: _offset, startBit: _start, bitLength: _length, ...kept } = code ?? fresh;
  const { scale: _a, offset: _b, ...plain } = fresh;
  // A type wide enough for the old value may not be for the new one, so it only grows.
  const value = shape.kind === 'values' ? kept.value : code?.value === 'double' ? 'double' : plain.value;
  const entry: CodeField = { ...kept, raw, value, ...(fresh.scale === undefined ? {} : { scale: fresh.scale }), ...(fresh.offset === undefined ? {} : { offset: fresh.offset }) };
  const tags = new Set([...others.map((x) => x.tag), ...(shape.kind === 'word' ? WORD_PARTS : [])]);
  const label = field
    ? { tag: field.tag, name: field.name, color: field.color, signalId: s.id }
    : { tag: makeTag(s.name, tags), name: s.name, color: SIGNAL_COLORS[others.filter((x) => x.signalId).length % SIGNAL_COLORS.length], signalId: s.id };

  let made: LayoutField;
  let fields: LayoutField[];
  if (shape.kind === 'word') {
    if (others.some((x) => x.signalId)) { problems.place = 'A number needs an ARINC 429 word of its own, and this one carries another signal.'; return undefined; }
    const parts = bnrFields(label, entry, { dataBits: len!, neededBits: len!, scale: step }, s.unit, (s.min ?? -1) < 0);
    made = parts.find((x) => x.signalId)!;
    // Whatever was written about the sign still holds.
    fields = [...others, ...parts.map((x) => (x.tag === 'SGN' ? layout.fields.find((y) => y.tag === 'SGN') ?? x : x))];
  } else {
    const start = at! - layout.origin;
    const place = { start, len: len! };
    made = { ...label, ...place, detail: shape.kind === 'values' && field ? field.detail.replace(position(layout, field), position(layout, place)) : detailOf(s, layout, enc, place), code: entry };
    fields = [...others, made];
  }
  const order = !h.f.layout && draft.byteOrder ? orderFor(layout, draft.byteOrder) : {};
  const next: Layout = { ...layout, ...order, fields: fields.sort((x, y) => x.start - y.start) };

  holdsRange(h, next, made, codeEntries(made)[0], problems);
  if (shape.kind !== 'word') placeProblems(h, next, made, others, problems, offers);
  fitOffers(h, draft, { step: step!, offset: offset!, len: len!, start: made.start }, others, problems, offers);

  const before = field && byteOrderOf(bus, layout, field, code);
  const after = byteOrderOf(bus, next, made, codeEntries(made)[0]);
  if (after && after.state !== 'known' && after.state !== before?.state) {
    if (shape.asksOrder) problems.byteOrder = 'Choose the byte order. A value that spans bytes cannot be read without it.';
    else if (after.state === 'conflict') problems.start = 'It would span bytes, and the byte order of this frame does not agree with how its bits are numbered. Keep it inside one byte.';
    else notes.push('It spans bytes, and the byte order of this frame is not fully recorded, so how it is sent is not settled.');
  }
  if (shape.startsLayout) notes.push(`This starts the bit layout of the frame${next.byteOrder === 'little' && next.bitNumbering === 'lsb0' ? ', in Intel byte order' : ''}. Its other signals have no place in it yet.`);
  return next;
}

/** Says when the encoding cannot carry every value the signal needs. Nothing is cut off to make it fit. */
function holdsRange(h: Here, l: Layout, f: LayoutField, c: CodeField, problems: SentProblems): void {
  const { s, shape } = h;
  const { width } = codeSpan(l, f, c);
  const u = s.unit ? ` ${s.unit}` : '';
  const reasons = assess(s, l, f, c).reasons;
  if (shape.kind === 'values') {
    if (assess(s, l, f, c).status === 'fails') problems.width = `It does not fit: ${reasons.join('; ')}.`;
    return;
  }
  const holds = representable(c, width);
  if (!holds) return;
  const slack = Math.abs(c.scale ?? 1) * 1e-6;
  if (s.min !== undefined && s.max !== undefined && (s.min < holds.min - slack || s.max > holds.max + slack)) {
    problems[shape.locked ? 'step' : 'width'] = `${width} bits${shape.kind === 'word' ? ' with the sign' : ''} at ${plainNumber(c.scale ?? 1)}${u} hold ${plainNumber(holds.min)} to ${plainNumber(holds.max)}${u}. ${s.name} needs ${plainNumber(s.min)} to ${plainNumber(s.max)}${u}.`;
  }
  const clash = reasons.filter((x) => x.startsWith('count '));
  const top = /^u/.test(c.raw) ? 2 ** width - 1 : 2 ** (width - 1) - 1;
  const beyond = [...(c.invalid ?? []), ...(c.reserved ?? []).map((x) => x.to)].filter((n) => n > top);
  if (beyond.length) clash.push(`count ${beyond.join(', ')} is set aside, but ${width} bits stop at ${top}`);
  if (clash.length && !problems.width) problems.step ??= `It does not agree with the counts set aside: ${clash.join('; ')}.`;
}

function placeProblems(h: Here, l: Layout, made: LayoutField, others: LayoutField[], problems: SentProblems, offers: Offer[]): void {
  const last = l.total - 1 + l.origin;
  const [from, to] = dataUnits(h);
  const hits = overlaps(l).filter((pair) => pair.includes(made)).map(([x, y]) => (x === made ? y : x));
  if (made.start + made.len > l.total) problems.start = `It would end at ${l.unit} ${made.start + made.len - 1 + l.origin}, past the last one, ${last}.`;
  else if (made.start < from || made.start + made.len > to) problems.start = 'An ARINC 429 value belongs in bits 11 to 29.';
  else if (hits.length) problems.start = `It would overlap ${list(hits.map((x) => `${x.name} at ${position(l, x)}`))}. Nothing is moved to make room.`;
  if (!problems.start || problems.width) return;
  const room = roomFor(h.layout, others, made.len, undefined, dataUnits(h));
  if (room !== undefined) offers.push({ label: `Move it to ${position(l, { start: room, len: made.len })}`, patch: { start: String(room + l.origin) } });
  else problems.start += ` ${noRoom(h, others, made.len)}`;
}

function noRoom(h: Here, others: LayoutField[], len: number): string {
  const free = Math.max(0, ...usage({ ...h.layout, fields: others }).gaps.map((g) => g.len));
  const limit = payloadLimit(h.bus);
  const full = sendsWords(h.bus) || (limit && (h.f.payloadBytes ?? 0) >= limit.bytes);
  return `No stretch of ${len} free ${h.layout.unit}s is left in this frame; the longest is ${free}. ${full ? 'Its payload cannot grow on this bus. Use a coarser resolution, or another frame.' : 'Use a coarser resolution, or a longer payload under Frame settings.'}`;
}

/** Ways to make the range fit: enough bits, or a step coarse enough for the bits there are. */
function fitOffers(h: Here, draft: SentDraft, is: { step: number; offset: number; len: number; start: number }, others: LayoutField[], problems: SentProblems, offers: Offer[]): void {
  const { s, shape, layout } = h;
  if (!problems.width || shape.kind === 'values' || s.min === undefined || s.max === undefined || is.step <= 0) return;
  const unit = UNITS[layout.unit];
  const u = s.unit ? ` ${s.unit}` : '';
  const signed = shape.kind === 'word' || draft.format === 'signed';
  const c = counts(s, is.step, is.offset)!;
  if (!signed && c.lo < -1e-6) {
    offers.push({ label: `Count from ${plainNumber(s.min)}${u}`, patch: { offset: String(s.min) } });
    return;
  }
  const bits = shape.kind === 'word' ? sizeBnr(s.min, s.max, is.step).neededBits : bitsFor(c.lo, c.hi, signed);
  const len = bits === undefined ? undefined : Math.ceil(bits / unit);
  const names = layout.unit === 'bit' ? 'bits' : 'bytes';
  if (len !== undefined && len > is.len) {
    if (shape.kind === 'word') {
      if (len <= BNR_DATA_BITS) offers.push({ label: `Use ${len} data bits`, patch: { width: String(len) } });
      else problems.width += ` That takes ${len} data bits, and an ARINC 429 word has ${BNR_DATA_BITS}.`;
    } else {
      const start = roomFor(layout, others, len, is.start, dataUnits(h));
      if (start === undefined) problems.width += ` That takes ${len} ${names}. ${noRoom(h, others, len)}`;
      else offers.push({ label: `Use ${len} ${names}${start === is.start ? '' : `, at ${position(layout, { start, len })}`}`, patch: { width: String(len), start: String(start + layout.origin) } });
    }
  }
  // The finest step the bits allow, rounded up so that it still fits.
  const most = shape.kind === 'word' ? 2 ** is.len - 1 : signed ? 2 ** (is.len * unit - 1) - 1 : 2 ** (is.len * unit) - 1;
  const exact = Math.max(Math.abs(s.max - is.offset), Math.abs(s.min - is.offset)) / most;
  const digit = 10 ** (Math.floor(Math.log10(exact)) - 2);
  const coarse = Number((Math.ceil(exact / digit - 1e-9) * digit).toPrecision(6));
  if (coarse > is.step) offers.push({ label: `Use a coarser ${plainNumber(coarse)}${u} per count`, patch: { step: String(coarse) } });
}
