import type { Bus, CodeField, Frame, Layout, LayoutField, Signal } from '../../../core/model/types';
import { sameBits, wireBits } from '../dbc/bits';
import { position } from '../layout';
import { byteOrderOf, codeSpan, frameAddress, frameName, isNumeric, layoutSignals, placeOf, rangeOfCodes, wordOn, type ByteOrder } from '../onWire';
import { addressesClash, addressWords, carriesLevels, packingStyle, payloadRule, valueOf, wholeWords } from '../../../core/protocols';
import { ssmRows } from './ssm';

/**
 * Two ways of putting a message on a bus, held against each other field by field: what an LRU sends, and what a receiver
 * expects. Only what a receiver would notice counts. Names, IDs of records and generated code do not.
 */

export type WireField = 'frame' | 'address' | 'sdi' | 'ssm' | 'length' | 'rate' | 'signal' | 'position' | 'sign' | 'scale' | 'offset' | 'byte order' | 'meaning';

/** One field of a frame or of a signal in it, with both values. */
export interface WireRow {
  field: WireField;
  /** The frame where there are several, or the signal. Empty for the only frame. */
  about: string;
  /** "ID", "SDI", "Bits". */
  label: string;
  sent: string;
  expected: string;
  same: boolean;
  /** Why nobody can say whether it fits. Then it is neither a match nor a mismatch, and `same` is false. */
  unassessed?: string;
  /** What is expected is the least that will do. */
  atLeast?: true;
  /** The IDs of the two frames that were held against each other, so that a screen can lead to them. */
  frames?: { sent: string; expected: string };
}
/** Known to differ, and not only unknown. */
export const isMismatch = (x: WireRow): boolean => !x.same && x.unassessed === undefined;
/** All that is not the same is what an SSM means, and nobody knows that. It is not assessed, and not wrong (issue 381). */
export const unknownSsmOnly = (rows: readonly WireRow[]): boolean => {
  const off = rows.filter((x) => !x.same);
  return off.length > 0 && off.every((x) => x.field === 'ssm' && x.unassessed !== undefined);
};
export type RowVerdict = 'Match' | 'Compatible' | 'Mismatch' | 'Unassessed';
/** In a word, for a person. More often than expected is another value, and does no harm. */
export const verdictOf = (x: WireRow): RowVerdict => (x.unassessed !== undefined ? 'Unassessed' : !x.same ? 'Mismatch' : x.atLeast && x.sent !== x.expected ? 'Compatible' : 'Match');
export interface WireComparison {
  /** A receiver of the one can read the other, as far as both say. What is unassessed is no match. */
  equal: boolean;
  rows: WireRow[];
}

const NOT = 'not stated';
/** One side does not state it, so nobody can say whether it fits. */
const unstated = (a: string, b: string): Pick<WireRow, 'unassessed'> => (a === b ? {} : a === NOT ? { unassessed: 'The sender does not state it.' } : b === NOT ? { unassessed: 'What is expected does not state it.' } : {});
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1e-9, Math.abs(a), Math.abs(b));
const shown = (n: number) => String(Number(n.toPrecision(12))).replace('-', '−');

/** The bits of a signal, in the numbers of the layout: "bits 14–28". */
function bitsOf(l: Layout, f: LayoutField, c: CodeField | undefined): { start: number; width: number; text: string } {
  const { start, width } = codeSpan(l, f, c ?? { name: '', value: '', raw: '' });
  return { start, width, text: position({ ...l, unit: 'bit' }, { start, len: width }) };
}

const signOf = (c: CodeField | undefined): string => (!c ? NOT : /^i/.test(c.raw) ? 'signed' : /^u/.test(c.raw) ? 'unsigned' : c.raw);
const endText = (l: Layout) => (l.bitNumbering === undefined ? NOT : l.bitNumbering === 'lsb0' ? 'lowest' : 'highest');
const orderText = (o: ByteOrder | undefined) => (o?.state === 'known' ? `${o.order}-endian` : NOT);

/** What the raw counts say beside a number: the values of an enumeration, and which counts are not valid or never used. */
function meaningOf(s: Signal | undefined, c: CodeField | undefined): string {
  const values = s?.type === 'enum' ? (s.enumValues ?? []).filter((v) => !v.reserved).map((v) => `${v.value} ${v.name}`) : [];
  const counts = (all: string[] | undefined, what: string) => (all?.length ? [`${all.join(', ')} ${what}`] : []);
  return [...values, ...counts(c?.invalid && [...c.invalid].sort((a, b) => a - b).map(String), 'not valid'), ...counts(c?.reserved?.map(rangeOfCodes).sort(), 'reserved')].join(', ');
}

interface Context { bus: Bus; signals: readonly Signal[]; /** Between two revisions of one message a higher rate is a change that a reader has to accept. */ exactRate?: boolean; /** Both sides are one record, or it before and after an edit. Then the same words mean the same, known or not. */ oneRecord?: boolean }

function signalRows(id: string, sent: Frame, expected: Frame, { bus, signals }: Context): WireRow[] {
  const s = signals.find((x) => x.id === id);
  const about = s?.name ?? id;
  const row = (field: WireField, label: string, a: string, b: string, same = a === b): WireRow => ({ field, about, label, sent: a, expected: b, same, ...(same ? {} : unstated(a, b)) });
  const [x, y] = [placeOf(sent.layout, id), placeOf(expected.layout, id)];
  // What is not laid out in the expected frame is not expected at a place.
  if (!y || !expected.layout) return [row('signal', 'Signal', x || sent.signalIds?.includes(id) ? 'sent' : 'not sent', 'expected', !!x || !!sent.signalIds?.includes(id))];
  const b = bitsOf(expected.layout, y.field, y.code);
  // A frame that says neither its signals nor their places may well carry it.
  if (!x || !sent.layout) return [sent.signalIds?.includes(id) || (!sent.signalIds && !sent.layout) ? row('position', 'Bits', NOT, b.text) : row('signal', 'Signal', 'not sent', 'expected', false)];
  const a = bitsOf(sent.layout, x.field, x.code);
  const placed = a.start === b.start && a.width === b.width;
  // The same bits can have other numbers: those of a byte are counted from either end.
  const bits = !wholeWords(bus) && sameBits(wireBits(sent.layout, a.start, a.width), wireBits(expected.layout, b.start, b.width));
  const out = [row('position', 'Bits', a.text, b.text, placed || bits)];
  const [p, q] = [byteOrderOf(bus, sent.layout, x.field, x.code), byteOrderOf(bus, expected.layout, y.field, y.code)];
  if (p || q) out.push(row('byte order', 'Byte order', orderText(p), orderText(q), bits || orderText(p) === orderText(q)));
  else if (!wholeWords(bus) && placed && !bits && sent.layout.bitNumbering !== expected.layout.bitNumbering) out.push(row('byte order', 'Bit 0 of a byte', endText(sent.layout), endText(expected.layout)));
  if (s && isNumeric(s.type)) {
    const offset = [x.code?.offset ?? 0, y.code?.offset ?? 0];
    const unit = s.unit ? ` ${s.unit}` : '';
    // A code entry without a scale counts by one. Without an entry nobody has said how it counts.
    const scale = (c: CodeField | undefined) => (c ? `${shown(c.scale ?? 1)}${unit} per count` : NOT);
    // How a number of 16 bits is held in software is not on the wire, whether it is signed is.
    if (x.code || y.code) out.push(row('sign', 'Raw value', signOf(x.code), signOf(y.code)), row('scale', 'Scale', scale(x.code), scale(y.code), !!x.code && !!y.code && near(x.code.scale ?? 1, y.code.scale ?? 1)));
    if (x.code && y.code && (offset[0] || offset[1])) out.push(row('offset', 'Offset', `${shown(offset[0])}${unit}`, `${shown(offset[1])}${unit}`, near(offset[0], offset[1])));
  }
  const [m, n] = [meaningOf(s, x.code), meaningOf(s, y.code)];
  if (m !== n) out.push(row('meaning', 'Values', m || NOT, n || NOT));
  return out;
}

function frameRows(sent: Frame, expected: Frame, about: string, at: Context): WireRow[] {
  const { bus } = at;
  const row = (field: WireField, label: string, a: string, b: string, same = a === b): WireRow => ({ field, about, label, sent: a, expected: b, same, ...(same ? {} : unstated(a, b)) });
  const out: WireRow[] = [];
  const [x, y] = [frameAddress(bus, sent)?.trim(), frameAddress(bus, expected)?.trim()];
  const words = addressWords(bus);
  const title = words.isName ? 'Label' : 'ID';
  // A label is written as C has it, 0206. A person knows it as 206.
  const plain = (t: string | undefined) => (!t ? NOT : words.isName ? t.replace(/^0(?=\d)/, '') : t);
  if (y) out.push(row('address', title, plain(x), plain(y), !!x && addressesClash(bus, x, y)));
  const [p, q] = [wordOn(bus, sent)?.source, wordOn(bus, expected)?.source];
  if (q !== undefined) out.push(row('sdi', 'SDI', p ?? NOT, q));
  if (packingStyle(bus) === 'words') {
    for (const { label, sent: a = NOT, expected: b, same, why } of ssmRows(sent, expected, at.signals, at.oneRecord)) out.push({ field: 'ssm', about, label, sent: a, expected: b, same, ...(why === undefined ? {} : { unassessed: why }) });
  }
  if (!valueOf(payloadRule(bus.protocol))?.fixed && expected.payloadBytes !== undefined) {
    const bytes = (n: number | undefined) => (n === undefined ? NOT : `${n} ${n === 1 ? 'byte' : 'bytes'}`);
    out.push(row('length', 'Length', bytes(sent.payloadBytes), bytes(expected.payloadBytes)));
  }
  // More often than expected does no harm to one that never saw the other: a receiver reads what came last.
  if (expected.rateHz > 0) out.push({ ...row('rate', 'Rate', sent.rateHz > 0 ? `${sent.rateHz} Hz` : NOT, `${expected.rateHz} Hz`, (sent.rateHz > expected.rateHz && !at.exactRate) || near(sent.rateHz, expected.rateHz)), ...(at.exactRate ? {} : { atLeast: true as const }) });
  const ids = [...new Set([...(expected.signalIds ?? []), ...layoutSignals(expected.layout)])];
  return [...out, ...ids.flatMap((id) => signalRows(id, sent, expected, at))];
}

/**
 * What is expected of a signal and not said: where it is, or how it is coded. `ids` are those that no expected frame
 * says whole. One that the comparison tells already is not told twice.
 */
export function unstatedRows(ids: readonly string[], isSent: (id: string) => boolean, sent: readonly Frame[], expected: readonly Frame[], told: readonly WireRow[], { signals }: Context): WireRow[] {
  return ids.flatMap((id): WireRow[] => {
    const about = signals.find((x) => x.id === id)?.name ?? id;
    if (told.some((x) => x.about === about && !x.same)) return [];
    if (!isSent(id)) return [{ field: 'signal', about, label: 'Signal', sent: 'not sent', expected: 'expected', same: false }];
    const unassessed = 'What is expected does not state it.';
    const [there] = sent.flatMap((f) => { const at = placeOf(f.layout, id); return f.layout && at ? [bitsOf(f.layout, at.field, at.code).text] : []; });
    if (!expected.some((f) => placeOf(f.layout, id))) return [{ field: 'position', about, label: 'Bits', sent: there ?? NOT, expected: NOT, same: false, unassessed }];
    return [{ field: 'scale', about, label: 'Scale', sent: NOT, expected: NOT, same: false, unassessed }];
  });
}

/** How like two frames are, to tell which of several is meant: the ID and the source first, then the signals. */
function likeness(sent: Frame, expected: Frame, bus: Bus): number {
  const [a, b] = [frameAddress(bus, sent), frameAddress(bus, expected)];
  const same = a && b && addressesClash(bus, a, b) ? 100 : 0;
  const source = wordOn(bus, sent)?.source === wordOn(bus, expected)?.source ? 50 : 0;
  const has = new Set([...(sent.signalIds ?? []), ...layoutSignals(sent.layout)]);
  const shared = [...new Set([...(expected.signalIds ?? []), ...layoutSignals(expected.layout)])].filter((id) => has.has(id)).length;
  return same || shared ? same + (same ? source : 0) + shared * 10 : 0;
}

/**
 * Every field of what is expected, beside what is sent. Frames and signals that are sent besides do no harm, and are not
 * told. A frame that a receiver expects and nobody sends is.
 */
export function compareOnWire(sent: readonly Frame[], expected: readonly Frame[], at: Context): WireComparison {
  // The likest first, so that a frame that is not sent takes none that belongs to another.
  const pairs = new Map<Frame, Frame>();
  const taken = new Set<Frame>();
  for (const { x, y } of expected.flatMap((e) => sent.map((f) => ({ x: f, y: e, n: likeness(f, e, at.bus) }))).filter((c) => c.n > 0).sort((a, b) => b.n - a.n)) {
    if (!pairs.has(y) && !taken.has(x)) { pairs.set(y, x); taken.add(x); }
  }
  const rows = expected.flatMap((y): WireRow[] => {
    const name = frameName(at.bus, y) || frameAddress(at.bus, y) || y.id;
    const about = expected.length > 1 ? name : '';
    const x = pairs.get(y);
    if (!x) return [{ field: 'frame' as const, about: name, label: packingStyle(at.bus) === 'words' ? 'Word' : 'Frame', sent: 'not sent', expected: 'expected', same: false }];
    return frameRows(x, y, about, at).map((r) => ({ ...r, frames: { sent: x.id, expected: y.id } }));
  });
  return { equal: rows.length > 0 && rows.every((x) => x.same), rows };
}

/** Whether frames say anything on such a bus. */
export const isCompared = (bus: Pick<Bus, 'protocol'>): boolean => !carriesLevels(bus);

const said = (x: WireRow) => `${x.about ? `${x.about}: ` : ''}${x.label === 'Bits' ? '' : `${x.label} `}`;
/** Why a row is unassessed, where its two values do not say it themselves by being not stated. */
export const reasonOf = (x: WireRow): string | undefined => (x.sent !== NOT && x.expected !== NOT ? x.unassessed : undefined);
/** "SDI 00, expected 01. [Radio Height]: bits 14–28, expected bits 13–28." What nobody can say is told with the reason. */
export const differsText = (c: WireComparison): string => {
  const placeless = (x: WireRow) => x.field === 'position' && x.expected === NOT;
  const many = c.rows.filter(placeless).length > 3 ? [`The bits of ${c.rows.filter(placeless).length} signals are not stated in what is expected.`] : [];
  return [...c.rows.filter((x) => !x.same && !(many.length && placeless(x))).map(differText), ...many].join(' ');
};
function differText(x: WireRow): string {
  if (x.sent === 'not sent') return `${x.about || x.label} is expected and not sent.`;
  const why = reasonOf(x);
  if (x.sent === NOT && x.expected === NOT) return `${x.about ? `${x.about}: ` : ''}${x.label} not stated on either side.`;
  return `${said(x)}${x.sent}, expected ${x.expected}.${why ? ` Not assessed: ${why}` : ''}`;
}
/** "label 164, [Radio Height]": the few things by which a person sees that the two are the same message. */
export const sameText = (c: WireComparison): string => c.rows.filter((x) => x.same).map((x) => `${said(x)}${x.sent}`).join(', ');
