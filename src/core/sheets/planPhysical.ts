import { shapeProblems } from '../stored/validate';
import type { AnalogChannel, AnalogEnd, Bus, CodeField, Connector, Discrete, DiscreteLink, Frame, Layout, LayoutField, PinDef, Realization, Signal } from '../model/types';
import { makeTag, SIGNAL_COLORS, snake } from '../autoAssign';
import { contactIds, EMPTY_PIN } from '../connectorFace';
import { connectorLibrary, findType } from '../connectorTypes';
import { editEncoding, editTransmission, setConnectors, setDiscreteLinks, importedRecord, transmit } from '../designEdits';
import { same } from '../diff';
import type { WholeDesign } from '../instances/hardware';
import { codeEntries, frameAddress, realizationTitle } from '../frames';
import { overlaps, position } from '../layout';
import { busByName, messageById, signalById } from '../lookup';
import { bracketed, plainName } from '../newSignal';
import { addressChange, addressNormal, addressProblem, carriesChannels, carriesFrames, carriesLevels, emptyLayout, payloadRule, valueOf } from '../protocols';
import { bitLayout } from '../protocols/read';
import { list } from '../routing';
import { columnOf, sheetOf, type Column } from './columns';
import type { FileRow } from './mapping';
import type { Planner, Rec } from './planner';
import { heldText } from './held';
import { inUnit } from './inUnit';
import { align, OwnFrames, setWays, wayOf, type Way } from './planInstalled';
import { at, isSpan, put } from './rows';

/** What the rows about frames, wires and connectors do. Each function reads one sheet, or those that are about one record. */

type Hit = { is: string } | { problem: string };

/** The notes of cells whose value a description says, which an import does not write into one LRU. */
const SHARED = 'Values that a description says';
/**
 * A row that gives a record other values, held against what the descriptions say of the LRUs (issue 408). `into` puts what
 * the row is about into the record, and `out` reads it back. A cell whose value cannot be taken is left out and told, and
 * the other cells of the row are taken. A row that is new, or of which no cell can be told apart, is refused as a whole.
 */
function taken<R extends Connector | DiscreteLink | AnalogChannel, X extends object>(
  pl: Planner, r: Rec, collection: keyof WholeDesign, record: R | undefined, row: X | undefined, next: X, into: (record: R, x: X) => R, out: (record: R) => X,
): { record: R; row: X } | { problem: string } {
  const all = importedRecord(pl.q, collection, record, into(record as R, next));
  if ('is' in all) return { record: all.is, row: out(all.is) };
  if (!row || !record) return all;
  let now = record;
  let told = false;
  for (const c of sheetOf(r.sheet).columns) {
    if (c.path === undefined || same(at(row, c.path), at(next, c.path))) continue;
    const one = importedRecord(pl.q, collection, now, into(now, put(out(now), c.path, at(next, c.path))));
    if ('is' in one) { now = one.is; continue; }
    told = true;
    r.details = r.details.filter((d) => !d.text.startsWith(`${c.heading}: `));
    pl.refuse(r, c, SHARED, one.problem);
  }
  return told ? { record: now, row: out(now) } : all;
}
const keyed = (...xs: (string | number | undefined)[]) => (xs.every((x) => x === undefined) ? undefined : xs.map((x) => (typeof x === 'string' ? plainName(x) : x ?? '')).join('|'));

/** The transmission a row is about: by its ID, or by the message and the bus where these leave only one. */
function transmissionOf(pl: Planner, r: FileRow, of: Map<string, Realization[]>): Hit {
  const id = pl.text(r, 'transmission');
  if (id !== undefined) return pl.find('transmission', id);
  const m = pl.pick(r, 'message', 'messageId', 'message');
  if (!m) return { problem: 'It does not say which message it is about.' };
  if ('problem' in m) return m;
  const bus = pl.text(r, 'bus');
  const b = bus === undefined ? undefined : pl.find('bus', bus);
  if (b && 'problem' in b) return b;
  const hits = (of.get(m.is) ?? []).filter((x) => !b || x.bus === b.is);
  const name = messageById(pl.q, m.is)?.name ?? m.is;
  return hits.length === 1 ? { is: hits[0].id } : { problem: hits.length ? `${name} has ${hits.length} transmissions${b ? ` on ${b.is}` : ''}. Give the ID of one.` : `${name} is not sent${b ? ` on ${b.is}` : ''}. It needs a row on the sheet Transmissions.` };
}
function byMessage(pl: Planner): Map<string, Realization[]> {
  const out = new Map<string, Realization[]>();
  for (const r of pl.q.realizations as Realization[]) { const so = out.get(r.messageId); if (so) so.push(r); else out.set(r.messageId, [r]); }
  return out;
}

export function transmissions(pl: Planner) {
  if (!pl.has('transmissions')) return;
  const of = byMessage(pl);
  const t = pl.table<Realization>(pl.q.realizations as Realization[], (r) => r.id, () => undefined);
  const changed = new Map<string, Realization>();
  const seen = new Set<string>();
  const ways = new Map<string, Way>();
  const made: string[] = [];
  for (const r of pl.recs('transmissions', (x) => { const id = pl.text(x, 'id'); return id ? `#${id}` : keyed(pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.text(x, 'bus')); })) {
    const [m, b] = [pl.pick(r, 'message', 'messageId', 'message'), pl.find('bus', pl.text(r, 'bus') ?? '')];
    const shown = pl.nameIn(r);
    const given = pl.text(r, 'id');
    if (!m || 'problem' in m) { pl.out(r, shown, m && 'problem' in m ? m.problem : 'It does not say which message is sent.'); continue; }
    if (pl.text(r, 'bus') === undefined || 'problem' in b) { pl.out(r, shown, 'problem' in b && pl.text(r, 'bus') !== undefined ? b.problem : 'Bus is missing.'); continue; }
    const name = `${messageById(pl.q, m.is)!.name} on ${b.is}`;
    const example = pl.value<boolean>(r, 'example') === true;
    const there = (of.get(m.is) ?? []).filter((x) => x.bus === b.is && !!x.example === example);
    // Without an ID, or with one of another workbook, the message and the bus say which one it is.
    const twin = given !== undefined && (t.all.has(given) || /^ICD-PHY-\d+$/.test(given)) ? undefined : there[0];
    if (twin && there.length > 1) { pl.out(r, name, `The project has ${list(there.map((x) => x.id))} for it. Give the ID.`); continue; }
    const it = twin ? { id: twin.id, was: twin } : pl.identify(r, 'transmission', t);
    if (!it) continue;
    if (twin) pl.call('transmission', given, twin.id);
    const { was } = it;
    if (was && (was.messageId !== m.is || was.bus !== b.is)) { pl.out(r, name, `${was.id} sends ${messageById(pl.q, was.messageId)?.name ?? was.messageId} on ${was.bus} in the project. An import does not move it.`, was.id); continue; }
    if (carriesLevels(busByName(pl.q, b.is)!)) { pl.out(r, name, `${b.is} carries discretes and no messages.`); continue; }
    const f = pl.fill(r, was, was ?? ({ id: it.id, messageId: m.is, bus: b.is, title: '', frames: [], ...(carriesChannels(busByName(pl.q, b.is)!) ? { channels: [] } : {}) } as Realization), (c) => c.key !== 'title' || example);
    const way = f.missing.length ? {} : wayOf(pl, r, m.is, it.id, was);
    if (!pl.close(r, was, { ...f, changed: f.changed || !!Object.keys(way).length }, name, it.id)) continue;
    if (Object.keys(way).length) ways.set(it.id, way);
    pl.enter(t, it.id, undefined, f.next);
    of.set(m.is, [...(of.get(m.is) ?? []).filter((x) => x.id !== it.id), f.next]);
    changed.set(it.id, f.next);
    seen.add(it.id);
    if (!was) { pl.q = transmit(pl.q, f.next); made.push(it.id); }
  }
  pl.q = editTransmission(pl.q, (r) => changed.has(r.id), (r) => { const { frames: _frames, ...own } = changed.get(r.id)!; return same(r, own) ? r : own; });
  setWays(pl, ways, made);
  pl.stays('transmissions', pl.base.realizations.filter((r) => !seen.has(r.id)).map((r) => r.id));
}

// ---------------------------------------------------------------------------

/** The frame a row of fields is about, or the frame a row of frames may be about already. */
function frameIn(pl: Planner, r: FileRow, frames: Frame[], bus: Bus): Frame | undefined {
  const address = pl.text(r, 'address');
  const label = pl.text(r, 'label');
  const normal = (x: string) => addressNormal(bus, x);
  if (address !== undefined) { const hits = frames.filter((f) => { const a = frameAddress(bus, f); return a !== undefined && normal(a) === normal(address); }); return hits.length === 1 ? hits[0] : undefined; }
  if (label !== undefined) { const hits = frames.filter((f) => f.label === label); if (hits.length === 1) return hits[0]; }
  return frames.length === 1 && label === undefined ? frames[0] : undefined;
}

const BYTES = { perRow: 8, major: 4, reversed: false, origin: 0, colLeft: 'byte +0', colRight: 'byte +7', tickNote: 'Eight bytes per row, thin lines between bytes, heavy lines every 4.' };

/** A layout without fields for a frame of which no bus is known. */
export function bareLayout(unit: 'bit' | 'byte', total: number, exact?: boolean): Layout {
  const { byteOrder: _byte, bitNumbering: _bit, ...plain } = bitLayout(Math.ceil(total / 8));
  return { ...plain, ...(unit === 'byte' ? BYTES : {}), ...(exact ? { colLeft: '', colRight: '', tickNote: '' } : {}), unit, total };
}

/** A layout to put fields into: that of the bus type, or a plain one in the unit and length of the file. */
function startLayout(pl: Planner, r: Rec, bus: Bus, f: Frame): Layout | undefined {
  const bytes = f.payloadBytes ?? valueOf(payloadRule(bus.protocol))?.fixed?.bytes;
  const [unit, total] = [pl.value<'bit' | 'byte'>(r, 'layout.unit'), pl.value<number>(r, 'layout.total')];
  const size = total === undefined ? bytes : unit === 'byte' ? total : unit === 'bit' ? Math.ceil(total / 8) : bytes;
  if (size === undefined) return undefined;
  // How bytes and bits are ordered is said by the file or not at all.
  const unordered = ({ byteOrder: _byte, bitNumbering: _bit, ...l }: Layout): Layout => l;
  const own = valueOf(emptyLayout(bus, size, { address: frameAddress(bus, f) }));
  if (own && (unit === undefined || own.unit === unit)) return { ...unordered(own), ...(total === undefined ? {} : { total }) };
  const plain = unordered(bitLayout(size));
  return unit === 'byte' ? { ...plain, ...BYTES, unit, total: total ?? size } : unit === 'bit' ? { ...plain, total: total ?? size * 8 } : undefined;
}

export function frames(pl: Planner) {
  if (pl.has('frames')) frameRows(pl);
  if (pl.has('fields')) fieldRows(pl);
  align(pl);
  const touched = new Set((pl.q.realizations as Realization[]).filter((r) => { const was = pl.base.realizations.find((x) => x.id === r.id); return !r.example && (!was || !same(was.frames, r.frames) || !same(was.channels, r.channels)); }).map((r) => r.id));
  // The title of an old one may have been written by hand, so only one that was made from the data is made again.
  pl.q = editTransmission(pl.q, (r) => touched.has(r.id), (own) => {
    const now = pl.q.realizations.find((r) => r.id === own.id) as Realization;
    const was = pl.base.realizations.find((r) => r.id === own.id) as Realization | undefined;
    return was && was.title !== realizationTitle(pl.base, was) ? own : { ...own, title: realizationTitle(pl.q, now) };
  });
}

/** What a row says of the layout itself. Its unit and length stay where the fields that are there would no longer fit. */
export function layoutCells(pl: Planner, r: Rec, was: Partial<Frame> | undefined, next: Frame, name: string): { next: Frame; changed: boolean } {
  const old = was?.layout;
  const f = pl.fill<Frame>(r, (old && was) as Frame | undefined, next, (c) => !!c.path?.startsWith('layout.') && !(old && ['layout.unit', 'layout.total'].includes(c.path)));
  for (const k of ['unit', 'total'] as const) if (old && pl.value(r, `layout.${k}`) !== undefined && pl.value(r, `layout.${k}`) !== old[k]) {
    const end = Math.max(0, ...old.fields.map((x) => x.start + x.len));
    const n = pl.value<number>(r, 'layout.total')!;
    if (k === 'total' && n >= end) { f.next = put(f.next, 'layout.total', n); f.changed = true; r.details.push({ text: `Layout length: ${old.total} → ${n}` }); }
    else pl.notes.push({ what: 'Layouts that stay as they are', place: `${r.place}, ${columnOf('frames', `layout.${k}`).heading}`, text: `${name}: the fields that are there would no longer fit.` });
  }
  return f;
}
/** The size that generated code needs beside a name, taken from the payload where the file does not say. */
export function codeCells(pl: Planner, r: Rec, was: Partial<Frame> | undefined, next: Frame, name: string, bytes = next.payloadBytes): Frame {
  if (!next.code || next.code.bytes !== undefined) return next;
  if (bytes !== undefined) return put(next, 'code.bytes', bytes);
  pl.notes.push({ what: 'Names in code that are not taken', place: r.place, text: `${name}: the payload size is needed with it.` });
  return put(next, 'code', was?.code);
}

function frameRows(pl: Planner) {
  const of = byMessage(pl);
  const now = new Map((pl.q.realizations as Realization[]).map((r) => [r.id, [...r.frames]]));
  const own = new OwnFrames(pl);
  const home = new Map([...own.transmissions.values()].flatMap((r) => r.frames.map((f) => [f.id, r.id] as const)));
  const seen = new Set<string>();
  const layouts = new Set(pl.all('fields').map((r) => keyed(pl.text(r, 'frame') ?? pl.text(r, 'messageId') ?? pl.text(r, 'message'))));
  const key = (x: FileRow) => { const id = pl.text(x, 'id'); return id ? `#${id}` : keyed(pl.text(x, 'transmission') ?? pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.text(x, 'bus'), pl.text(x, 'address'), pl.text(x, 'label')); };
  for (const r of pl.recs('frames', key)) {
    const given = pl.text(r, 'id');
    const shown = pl.nameIn(r);
    const owner = given !== undefined && home.has(given) ? { is: home.get(given)! } : transmissionOf(pl, r, of);
    if ('problem' in owner) { pl.out(r, shown, owner.problem, given); continue; }
    const real = pl.q.realizations.find((x) => x.id === owner.is) as Realization;
    const bus = busByName(pl.q, real.bus)!;
    const mine = now.get(owner.is)!;
    const name = `${messageById(pl.q, real.messageId)?.name ?? real.messageId} on ${real.bus}`;
    if (!carriesFrames(bus)) { pl.out(r, name, `${bus.name} carries no frames.`); continue; }
    if (r.cells.has('of') || own.held.why.has(real.messageId)) { const id = own.row(r, real, bus, name, frameIn(pl, r, real.frames.filter((f) => !seen.has(f.id)), bus)); if (id) { home.set(id, owner.is); seen.add(id); } continue; }
    const formed = given?.startsWith(`${owner.is}-F`) && /^\d{1,9}$/.test(given.slice(owner.is.length + 2));
    const was = mine.find((f) => f.id === given) ?? (formed ? undefined : frameIn(pl, r, mine.filter((f) => !seen.has(f.id)), bus));
    const id = was?.id ?? (formed && !pl.used.has(given!) ? given! : pl.counted((n) => `${owner.is}-F${n}`));
    pl.used.add(id);
    if (given !== undefined && given !== id) { pl.call('frame', given, id); r.details.push({ text: `${given} is ${id} in the project.` }); }

    let start: Frame = was ?? ({ id } as Frame);
    const address = pl.text(r, 'address');
    const wrong = address === undefined ? undefined : addressProblem(bus, address);
    const why = wrong?.status === 'known' ? wrong.value : wrong?.status === 'none' ? `Frames on ${bus.name} have no ID` : undefined;
    let moved = false;
    if (address !== undefined && why) pl.unread(r, columnOf('frames', 'address'), address, why.replace(/\.$/, ''), was?.address ? `It stays ${was.address}.` : 'It is not set.');
    else if (address !== undefined && (was === undefined || frameAddress(bus, was) === undefined || addressNormal(bus, frameAddress(bus, was)!) !== addressNormal(bus, address))) {
      if (was) r.details.push({ text: `ID on the bus: ${frameAddress(bus, was) ?? 'nothing'} → ${address}` });
      start = { ...start, ...addressChange(bus, start, address) };
      moved = true;
    }
    if (r.cells.get('address') && 'none' in r.cells.get('address')! && was?.address) { const { address: _gone, ...rest } = start; start = rest; moved = true; r.details.push({ text: `ID on the bus: ${was.address} → nothing` }); }
    const bad = r.cells.get('address');
    if (bad && 'bad' in bad) pl.unread(r, columnOf('frames', 'address'), bad.text, bad.bad, was?.address ? `It stays ${was.address}.` : 'It is not set.');
    // On ARINC 429 the label is the ID, so the two are never set apart.
    const label = pl.text(r, 'label');
    const labelled = address !== undefined && start.label !== undefined && moved;

    const flat = pl.fill(r, was, start, (c) => c.key !== 'address' && !(c.key === 'label' && labelled) && !c.path?.startsWith('layout.'));
    let next = flat.next;
    let changed = flat.changed || moved;
    if (labelled && label !== undefined && label !== next.label) r.details.push({ text: `Short name: ${next.label}, which goes with the ID.` });
    const wants = sheetOf('frames').columns.some((c) => c.path?.startsWith('layout.') && r.cells.has(c.key)) || layouts.has(keyed(given ?? pl.text(r, 'messageId') ?? pl.text(r, 'message')));
    if (!next.layout && wants) {
      const layout = startLayout(pl, r, bus, next);
      if (layout) next = { ...next, layout: { ...layout, fields: was ? layout.fields : [] } };
      else pl.notes.push({ what: 'Layouts that could not be made', place: r.place, text: `${name}: the payload size or the layout length is needed for it.` });
    }
    if (next.layout) {
      const f = layoutCells(pl, r, was, next, name);
      next = f.next;
      changed ||= f.changed;
    }
    next = codeCells(pl, r, was, next, name, next.payloadBytes ?? valueOf(payloadRule(bus.protocol))?.fixed?.bytes);
    if (!pl.close(r, was, { changed, missing: flat.missing }, address ? `${name}, ${address}` : name, id)) continue;
    now.set(owner.is, was ? mine.map((f) => (f === was ? next : f)) : [...mine, next]);
    home.set(id, owner.is);
    seen.add(id);
  }
  pl.q = editEncoding(pl.q, (r) => now.has(r.id), 'definition', (fs, r) => { const next = now.get(r.id)!; return same(fs, next) ? fs : next; });
  own.apply();
  pl.stays('frames', pl.base.realizations.flatMap((r) => r.frames).filter((f) => !seen.has(f.id)).map((f) => f.id));
}

// ---------------------------------------------------------------------------

/** What generated code calls the type of a value, from the type of its signal. Nothing is said for one that is not certain. */
const valueType = (s: Signal, raw: string) => (s.type === 'bool' ? 'bool' : s.type === 'float' ? 'float' : raw);

function fieldRows(pl: Planner) {
  const of = byMessage(pl);
  const homes = new Map((pl.q.realizations as Realization[]).flatMap((r) => r.frames.map((f) => [f.id, { r, f }] as const)));
  const own = new OwnFrames(pl);
  const groups = new Map<string, FieldRow[]>();
  for (const rec of pl.recs('fields', (x) => keyed(pl.text(x, 'frame') ?? pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.text(x, 'bus'), pl.text(x, 'address'), pl.value<number>(x, 'start'), pl.text(x, 'signalId') ?? pl.text(x, 'signal') ?? pl.text(x, 'name'), pl.text(x, 'code.name')))) {
    const shown = pl.nameIn(rec);
    const id = pl.text(rec, 'frame');
    let hit: Hit;
    if (id !== undefined) hit = pl.find('frame', id);
    else {
      const t = transmissionOf(pl, rec, of);
      const r = 'is' in t ? (pl.q.realizations.find((x) => x.id === t.is) as Realization) : undefined;
      const f = r && frameIn(pl, rec, r.frames, busByName(pl.q, r.bus)!);
      hit = f ? { is: f.id } : 'problem' in t ? t : { problem: `It is not certain which of the ${r!.frames.length} frames it is in. Give the ID of the frame, or its ID on the bus.` };
    }
    if ('problem' in hit) { pl.out(rec, shown, hit.problem); continue; }
    const [start, len] = [pl.value<number>(rec, 'start'), pl.value<number>(rec, 'len')];
    const { f } = homes.get(hit.is)!;
    for (const [k, v] of [['start', start], ['len', len]] as const) { const got = rec.cells.get(k); if (v === undefined && got && 'bad' in got) pl.unread(rec, columnOf('fields', k), got.text, got.bad, 'The row is left out.'); }
    if (start === undefined || len === undefined) { pl.out(rec, shown, `${start === undefined ? 'Start' : 'Length'} is missing or cannot be read.`, hit.is); continue; }
    if (!f.layout) { pl.out(rec, shown, 'Its frame has no layout: the payload size or the layout length is not given.', hit.is); continue; }
    const so = groups.get(hit.is);
    const row = { rec, start: start - f.layout.origin, len };
    if (so) so.push(row); else groups.set(hit.is, [row]);
  }

  const next = new Map<string, Frame>();
  for (const [id, rows] of groups) {
    const { r, f } = homes.get(id)!;
    const { name, signalIds } = messageById(pl.q, r.messageId)!;
    const why = own.held.why.get(r.messageId);
    const mine = why === undefined ? undefined : own.transmissions.get(r.id)?.frames.find((x) => x.id === id);
    const got = layoutWith(pl, f, { name, signalIds, sheet: 'Message signals' }, rows, why !== undefined && !mine?.layout ? { locked: heldText(why) } : { exact: !!mine && !f.layout!.fields.length });
    if (!got) continue;
    // Its own layout stays its own. What the rest of the frame is stays with the definition.
    if (mine) { if (got !== f && mine.layout) own.set(r.id, { ...mine, layout: got.layout }); } else next.set(id, got);
  }
  pl.q = editEncoding(pl.q, (r) => r.frames.some((f) => next.has(f.id)), 'definition', (fs) => fs.map((f) => next.get(f.id) ?? f));
  own.apply();
}

export interface FieldRow { rec: Rec; start: number; len: number }
/** What a frame is a frame of, and the sheet that says which signals that has. */
export interface Carrier { name: string; signalIds: string[]; sheet: string; within?: string }
/** `exact` takes a layout as the file has it, order and blanks included: it has to give the checksum it was released with. `locked` is why nothing may change. */
export interface LayoutRules { exact?: boolean; locked?: string }

/** The frame with the fields of the file in its layout. All of them or, when one cannot be there, none. */
export function layoutWith(pl: Planner, f: Frame, message: Carrier, rows: FieldRow[], { exact, locked }: LayoutRules = {}): Frame | undefined {
  const was = f.layout!;
  const tags = new Set(was.fields.map((x) => x.tag));
  const code = (c: Column) => !!c.path?.startsWith('code.');
  const done: { rec: Rec; old: boolean; changed: boolean; name: string }[] = [];
  let faults: string[] = [];
  const cannot = (rec: Rec, why: string) => faults.push(`${rec.place}: ${why}`);

  // Rows with one start and one length are values packed in one field.
  const places = new Map<string, typeof rows>();
  for (const x of rows) places.set(`${x.start}/${x.len}`, [...(places.get(`${x.start}/${x.len}`) ?? []), x]);
  const used = new Set<LayoutField>();
  const now = new Map<LayoutField, LayoutField>();
  let added = false;
  const made = [...places.values()].map((xs): LayoutField | undefined => {
    const signals = xs.map(({ rec }) => pl.pick(rec, 'signal', 'signalId', 'signal'));
    for (const [i, s] of signals.entries()) {
      if (s && 'problem' in s) cannot(xs[i].rec, s.problem);
      else if (s && !message.signalIds.includes(s.is) && !was.fields.some((x) => x.signalId === s.is || codeEntries(x).some((c) => c.signalId === s.is))) cannot(xs[i].rec, `${signalById(pl.q, s.is)?.name ?? s.is} is not in ${message.name}. Add it on the sheet ${message.sheet}.`);
    }
    const packed = xs.length > 1 && xs.every(({ rec }) => pl.value(rec, 'code.startBit') !== undefined || pl.value(rec, 'code.bitLength') !== undefined);
    const together = was.fields.some((x) => xs.every((_, i) => { const s = signals[i]; return s && 'is' in s && codeEntries(x).some((c) => c.signalId === s.is); }));
    // Two rows at one place are two values in one field only when they say which bits each of them has.
    if (xs.length > 1 && !packed && !together) cannot(xs[1].rec, `${xs.map(({ rec }) => pl.text(rec, 'signal') ?? pl.text(rec, 'name') ?? pl.nameIn(rec)).join(' and ')} are at the same place. If they are packed in one field, give Value start bit and Value bit length for each.`);
    if (faults.length) return undefined;
    const ids = signals.map((s) => (s as { is: string } | undefined)?.is);
    const [{ rec: first, start, len }] = xs;
    const named = pl.text(first, 'name');
    const carries = (x: LayoutField) => [x.signalId, ...codeEntries(x).map((c) => c.signalId)].filter(Boolean);
    // The one that carries the same signal, wherever it is now, or the one with the same name or place that carries none.
    const old = was.fields.find((x) => !used.has(x) && ids.some((s) => s && carries(x).includes(s))) ?? was.fields.find((x) => !used.has(x) && !ids.some(Boolean) && !carries(x).length && (x.name === named || (x.start === start && x.len === len)));
    if (old) used.add(old);
    const index = Math.max(0, message.signalIds.indexOf(ids.find(Boolean) ?? ''));
    const title = ids.map((s) => s && signalById(pl.q, s)?.name).filter(Boolean).join(' + ');
    const base: LayoutField = old ?? { tag: '', name: named ?? (title || 'Field'), start, len, color: ids.some(Boolean) ? SIGNAL_COLORS[index % SIGNAL_COLORS.length] : '#b8c0cc', detail: '', ...(xs.length === 1 && ids[0] ? { signalId: ids[0] } : {}) };
    const filled = pl.fill(first, old, base, (c) => !code(c));
    let field = { ...filled.next, start, len };
    const moved = !!old && (old.start !== start || old.len !== len);
    if (moved) first.details.push({ text: `Place: ${position(was, old)} → ${position(was, { start, len })}` });
    if (exact) field.tag ??= '';
    else if (!field.tag) field.tag = makeTag(field.name, tags);

    const entries = old ? codeEntries(old) : [];
    let differs = false;
    const taken = new Set<CodeField>();
    const nextEntries = xs.flatMap(({ rec: given }, i): CodeField[] => {
      const id = ids[i];
      const rec = inUnit(given, id === undefined ? undefined : signalById(pl.q, id)?.unit);
      const scale = rec.cells.get('code.scale');
      const name = pl.text(rec, 'code.name');
      const mine = entries.find((c) => !taken.has(c) && (xs.length === 1 && entries.length === 1 ? true : id !== undefined && c.signalId === id ? true : id === undefined && c.name === name));
      if (mine) taken.add(mine);
      const s = id === undefined ? undefined : signalById(pl.q, id);
      const got = pl.fill(rec, mine && { code: mine }, { code: mine ?? {} } as { code: CodeField }, code);
      let c = got.next.code as CodeField | undefined;
      let changed = got.changed;
      if (c && !mine && Object.keys(c).length) {
        if (!c.raw) { pl.notes.push({ what: 'Encodings that are not taken', place: rec.place, text: `${field.name}: Raw type is missing, so it is not known how the bits are read. Its scale, offset and names in code are not taken.` }); c = undefined; } else if (scale && 'bad' in scale) {
          // Without a scale one count is one unit, which the file does not say.
          pl.notes.push({ what: 'Encodings that are not taken', place: rec.place, text: `${field.name}: its scale cannot be read, so it is not known what a count stands for.` }); c = undefined;
        } else {
          c = { ...c, name: c.name ?? (s ? snake(s.name) : snake(field.name)), value: c.value ?? (s ? valueType(s, c.raw) : c.raw), ...(xs.length > 1 && id ? { signalId: id } : {}) };
        }
      } else if (c && !Object.keys(c).length) c = undefined;
      if (mine && xs.length > 1 && id && c && c.signalId !== id) { c = { ...c, signalId: id }; changed = true; }
      if (changed) differs = true;
      done.push({ rec: given, old: !!old && (xs.length === 1 || !!mine || !entries.length), changed: changed || (given === first && (filled.changed || moved)), name: `${field.name} in ${message.within ?? f.id}` });
      return c ? [c] : [];
    });
    // Values packed beside those of the file stay.
    const all = [...entries.filter((c) => !taken.has(c)), ...nextEntries];
    const bits = all.filter((c) => c.startBit !== undefined && c.bitLength !== undefined);
    for (const [i, a] of bits.entries()) for (const b of bits.slice(i + 1)) if (a.startBit! < b.startBit! + b.bitLength! && b.startBit! < a.startBit! + a.bitLength!) cannot(first, `${a.name} and ${b.name} share bits of the field ${field.name}.`);
    if (!old || differs || all.length !== entries.length) {
      const { code: _was, ...bare } = field;
      field = all.length ? { ...bare, code: all.length === 1 && !Array.isArray(old?.code) ? all[0] : all } : bare;
    }
    if (exact) field.detail ??= '';
    else if (!field.detail) field.detail = position(was, field);
    if (old) now.set(old, field); else added = true;
    if (moved) added = true;
    return field;
  });

  const kept = new Set(now.values());
  const all = [...was.fields.map((x) => now.get(x) ?? x), ...made.filter((x): x is LayoutField => !!x && !kept.has(x))];
  // A layout that has its fields in another order keeps it, unless one of them has a new place.
  const layout: Layout = { ...was, fields: added && !exact ? all.sort((a, b) => a.start - b.start) : all };
  if (!faults.length) {
    for (const x of layout.fields) if (x.start < 0 || x.start + x.len > layout.total) faults.push(`${x.name} is at ${position(layout, x)}, and the frame has ${layout.total} ${layout.unit}s.`);
    faults.push(...overlaps(layout).map(([a, b]) => `${a.name} and ${b.name} are at the same place, ${position(layout, a)} and ${position(layout, b)}.`));
  }
  if (faults.length) {
    faults = [...new Set(faults)];
    for (const { rec } of rows) pl.out(rec, `${pl.text(rec, 'name') ?? pl.nameIn(rec)}`, `The layout of ${f.id} stays as it was. ${faults[0]}${faults.length > 1 ? ` And ${faults.length - 1} more.` : ''}`, f.id);
    return undefined;
  }
  if (locked && done.some((x) => !x.old || x.changed)) {
    for (const x of done) if (!x.old || x.changed) pl.out(x.rec, x.name, locked, f.id); else pl.tell(x.rec, 'same', x.name, f.id);
    return undefined;
  }
  for (const x of done) pl.tell(x.rec, !x.old ? 'new' : x.changed ? 'changed' : 'same', x.name, f.id);
  const gone = was.fields.filter((x) => !used.has(x) && (x.signalId || codeEntries(x).some((c) => c.signalId)));
  if (gone.length) pl.kept.push(`Fields of ${f.id}: ${gone.map((x) => x.name).join(', ')}`);
  const next: Frame = same(was, layout) ? f : { ...f, layout };
  // A frame that lists what it carries lists what its layout has.
  const more = layout.fields.flatMap((x) => [x.signalId, ...codeEntries(x).map((c) => c.signalId)]).filter((x): x is string => !!x && !!f.signalIds && !f.signalIds.includes(x));
  return more.length ? { ...next, signalIds: [...f.signalIds!, ...new Set(more)] } : next;
}

// ---------------------------------------------------------------------------

export function connectors(pl: Planner) {
  const all = new Map(pl.q.connectors.map((c) => [`${c.dev}|${c.ref}`, c]));
  const had = new Set(all.keys());
  const library = connectorLibrary(pl.q);
  const seen = new Set<string>();
  for (const r of pl.recs('connectors', (x) => keyed(pl.text(x, 'lru'), pl.text(x, 'ref')))) {
    const shown = pl.nameIn(r);
    const [d, ref, type] = [pl.find('lru', pl.text(r, 'lru') ?? ''), pl.text(r, 'ref'), pl.text(r, 'type')];
    if ('problem' in d) { pl.out(r, shown, d.problem); continue; }
    if (!ref) { pl.out(r, shown, 'Connector is missing.'); continue; }
    const known = type === undefined ? undefined : library.find((t) => plainName(t.id) === plainName(type) || plainName(t.label) === plainName(type));
    if (type !== undefined && !known) { pl.out(r, shown, `The project knows no connector type ${type}. Add it on Connections first.`); continue; }
    if (known) r.cells = new Map(r.cells).set('type', { value: known.id, text: type! });
    const key = `${d.is}|${ref}`;
    const was = all.get(key);
    const f = pl.fill(r, was, was ?? ({ dev: d.is, ref, type: '', pins: {} } as unknown as Connector), (c) => c.key !== 'ref');
    const got = taken(pl, r, 'connectors', was, was, f.next, (_, x) => x, (x) => x);
    if ('problem' in got) { pl.out(r, `${d.is} ${ref}`, got.problem); seen.add(key); continue; }
    if (!pl.close(r, was, was ? { ...f, changed: !same(was, got.row) } : f, `${d.is} ${ref}`)) continue;
    all.set(key, got.record);
    seen.add(key);
  }
  for (const r of pl.recs('pins', (x) => keyed(pl.text(x, 'lru'), pl.text(x, 'connector'), pl.text(x, 'contact')))) {
    const shown = pl.nameIn(r);
    const d = pl.find('lru', pl.text(r, 'lru') ?? '');
    if ('problem' in d) { pl.out(r, shown, d.problem); continue; }
    const key = `${d.is}|${pl.text(r, 'connector')}`;
    const [c, contact] = [all.get(key), pl.text(r, 'contact') ?? ''];
    if (!c) { pl.out(r, shown, `${d.is} has no connector ${pl.text(r, 'connector') ?? ''}. It needs a row on the sheet Connectors.`); continue; }
    const type = findType(library, c.type);
    if (!Object.hasOwn(c.pins, contact) && !(type && contactIds(type).includes(contact))) { pl.out(r, shown, `${type?.label ?? c.type} has no contact ${contact}.`); continue; }
    const was = Object.hasOwn(c.pins, contact) ? c.pins[contact] : undefined;
    const f = pl.fill(r, was && { ...was }, { ...(was ?? EMPTY_PIN) });
    const pinOf = (x: object) => [0, 1, 2, 3, 4].map((i) => (x as Record<string, string>)[i] ?? '') as PinDef;
    const got = taken<Connector, object>(pl, r, 'connectors', c, was && { ...was }, f.next, (x, pin) => ({ ...x, pins: { ...x.pins, [contact]: pinOf(pin) } }), (x) => ({ ...x.pins[contact] }));
    if ('problem' in got) { pl.out(r, `${d.is} ${c.ref} contact ${contact}`, got.problem); continue; }
    const pin = pinOf(got.row);
    if (!pl.close(r, was, was ? { ...f, changed: !same(pinOf(was), pin) } : f, `${d.is} ${c.ref} contact ${contact}`)) continue;
    if (pin.some(Boolean)) all.set(key, got.record);
  }
  pl.q = setConnectors(pl.q, [...all.values()]);
  pl.stays('connectors', [...had].filter((k) => !seen.has(k)).map((k) => k.replace('|', ' ')));
}

// ---------------------------------------------------------------------------

export function discretes(pl: Planner) {
  const links = new Map(pl.q.discreteLinks.map((l) => [l.bus, l]));
  const homes = new Map(pl.q.discreteLinks.flatMap((l) => l.discretes.map((d) => [d.id, l.bus] as const)));
  // IDs of discretes are not among those that usedIds knows.
  const old = new Set([...JSON.stringify([pl.base.discreteLinks, pl.base.committed, pl.base.history, pl.base.baselines, pl.base.removedIds ?? {}, pl.base.signalBindings ?? []]).matchAll(/ICD-DSC-\d+/g)].map((m) => m[0]));
  for (const id of old) pl.used.add(id);
  const seen = new Set<string>();
  for (const r of pl.recs('discretes', (x) => { const id = pl.text(x, 'id'); return id ? `#${id}` : keyed(pl.text(x, 'bus'), pl.text(x, 'name')); })) {
    const shown = pl.text(r, 'name') ?? pl.nameIn(r);
    const [b, from, to] = [pl.find('bus', pl.text(r, 'bus') ?? ''), pl.find('lru', pl.text(r, 'from') ?? ''), pl.find('lru', pl.text(r, 'to') ?? '')];
    const bad = [b, from, to].find((x) => 'problem' in x) as { problem: string } | undefined;
    if (bad) { pl.out(r, shown, bad.problem); continue; }
    const [bus, a, z] = [b, from, to].map((x) => (x as { is: string }).is);
    if (!carriesLevels(busByName(pl.q, bus)!)) { pl.out(r, shown, `${bus} is not a discrete link.`); continue; }
    const link: DiscreteLink = links.get(bus) ?? { bus, from: a, to: z, discretes: [], source: [], receiver: [] };
    if (link.from !== a || link.to !== z) { pl.out(r, shown, `${bus} goes from ${link.from} to ${link.to}.`); continue; }
    const given = pl.text(r, 'id');
    const name = pl.text(r, 'name');
    const was = given && homes.get(given) === bus ? link.discretes.find((d) => d.id === given) : /^ICD-DSC-\d+$/.test(given ?? '') ? undefined : link.discretes.find((d) => name !== undefined && plainName(d.name) === plainName(name));
    if (!was && given && old.has(given)) { pl.out(r, shown, `${given} is or was the ID of another discrete. Leave the ID empty for a new one.`, given); continue; }
    const id = was?.id ?? (given && /^ICD-DSC-\d{1,9}$/.test(given) ? given : pl.counted((n) => `ICD-DSC-${String(n).padStart(4, '0')}`));
    if (name !== undefined) r.cells = new Map(r.cells).set('name', { value: bracketed(name), text: name });
    const f = pl.fill(r, was, was ?? ({ id, name: '', type: '', pins: '', trueLabel: '', falseLabel: '' } as unknown as Discrete));
    for (const k of ['type', 'pins', 'trueLabel', 'falseLabel'] as const) f.next[k] ??= '';
    const put = (l: DiscreteLink, x: Discrete) => ({ ...l, discretes: was ? l.discretes.map((d) => (d.id === id ? x : d)) : [...l.discretes, x] });
    const got = f.missing.length ? { record: link, row: f.next } : taken(pl, r, 'discreteLinks', link, was, f.next, put, (l) => l.discretes.find((d) => d.id === id)!);
    if ('problem' in got) { pl.out(r, f.next.name, got.problem, id); seen.add(id); continue; }
    if (!pl.close(r, was, was ? { ...f, changed: !same(was, got.row) } : f, got.row.name, id)) continue;
    links.set(bus, got.record);
    seen.add(id);
  }
  for (const r of pl.recs('discreteSettings', (x) => keyed(pl.text(x, 'bus'), pl.text(x, 'end'), pl.text(x, 'setting')))) {
    const shown = pl.nameIn(r);
    const [b, end, setting] = [pl.find('bus', pl.text(r, 'bus') ?? ''), pl.text(r, 'end') as 'source' | 'receiver' | undefined, pl.text(r, 'setting')];
    if ('problem' in b) { pl.out(r, shown, b.problem); continue; }
    const link = links.get(b.is);
    if (!link || !end || !setting) { pl.out(r, shown, !link ? `${b.is} has no discretes.` : `${end ? 'Setting' : 'End'} is missing.`); continue; }
    const was = link[end].find(([l]) => l.toLowerCase() === setting.toLowerCase());
    const f = pl.fill(r, was && { value: was[1] }, { value: was?.[1] ?? '' });
    const label = was?.[0] ?? setting;
    const set = (l: DiscreteLink, x: { value?: string }) => {
      const pair: [string, string] = [label, x.value ?? ''];
      return { ...l, [end]: was ? l[end].map((y) => (y[0] === label ? pair : y)) : [...l[end], pair] };
    };
    const got = taken<DiscreteLink, { value?: string }>(pl, r, 'discreteLinks', link, was && { value: was[1] }, f.next, set, (l) => ({ value: l[end].find((y) => y[0] === label)?.[1] ?? '' }));
    if ('problem' in got) { pl.out(r, shown, got.problem); continue; }
    if (!pl.close(r, was, was ? { ...f, changed: got.row.value !== was[1] } : f, shown)) continue;
    links.set(b.is, got.record);
  }
  pl.q = setDiscreteLinks(pl.q, [...links.values()]);
  pl.stays('discretes', pl.base.discreteLinks.flatMap((l) => l.discretes).filter((d) => !seen.has(d.id)).map((d) => d.name));
}

// ---------------------------------------------------------------------------

/** Analog channels, with their ends and figures. A channel is taken as a whole: one with a gap in it could not be opened. */
export function analog(pl: Planner) {
  if (!(['channels', 'ends', 'figures'] as const).some((s) => pl.has(s))) return;
  const of = byMessage(pl);
  const now = new Map((pl.q.realizations as Realization[]).flatMap((r) => (r.channels ?? []).map((c) => [c.id, { r: r.id, c, was: c as AnalogChannel | undefined }] as const)));
  const told = new Map<string, { rec: Rec; name: string; state: 'new' | 'changed' | 'same' }[]>();
  const say = (id: string, rec: Rec, name: string, was: unknown, f: { changed: boolean }) => { const so = told.get(id) ?? []; so.push({ rec, name, state: !was ? 'new' : f.changed ? 'changed' : 'same' }); told.set(id, so); };
  const gap = (rec: Rec, name: string, missing: string[], id: string) => { if (!missing.length) return false; pl.close(rec, undefined, { changed: false, missing }, name, id); return true; };

  for (const r of pl.recs('channels', (x) => { const id = pl.text(x, 'id'); return id ? `#${id}` : keyed(pl.text(x, 'transmission') ?? pl.text(x, 'messageId') ?? pl.text(x, 'message'), pl.text(x, 'bus'), pl.text(x, 'signalId') ?? pl.text(x, 'signal')); })) {
    const given = pl.text(r, 'id');
    const shown = pl.nameIn(r);
    const there = given === undefined ? undefined : now.get(given);
    const s = pl.pick(r, 'signal', 'signalId', 'signal');
    const t: Hit = there ? { is: there.r } : transmissionOf(pl, r, of);
    if ('problem' in t) { pl.out(r, shown, t.problem, given); continue; }
    if ((!s && !there) || (s && 'problem' in s)) { pl.out(r, shown, s && 'problem' in s ? s.problem : 'It does not say which signal it carries.', given); continue; }
    const sid = s ? (s as { is: string }).is : there!.c.signalId;
    if (there && there.c.signalId !== sid) { pl.out(r, shown, `${given} carries ${signalById(pl.q, there.c.signalId)?.name ?? there.c.signalId} in the project. An import does not change that.`, given); continue; }
    const real = pl.q.realizations.find((x) => x.id === t.is) as Realization;
    if (!carriesChannels(busByName(pl.q, real.bus)!)) { pl.out(r, shown, `${real.bus} is not an analog link.`); continue; }
    if (!messageById(pl.q, real.messageId)?.signalIds.includes(sid)) { pl.out(r, shown, 'Its signal is not in the message.'); continue; }
    const twin = there ?? [...now.values()].find((x) => x.r === t.is && x.c.signalId === sid);
    const formed = given?.startsWith(`${t.is}-A`) && /^\d{1,9}$/.test(given.slice(t.is.length + 2)) && !pl.used.has(given);
    const id = twin?.c.id ?? (formed ? given! : pl.counted((n) => `${t.is}-A${n}`));
    pl.used.add(id);
    if (given !== undefined && given !== id) pl.call('channel', given, id);
    const f = pl.fill(r, twin?.c, twin?.c ?? ({ id, signalId: sid, receivers: [] } as unknown as AnalogChannel));
    const name = `${signalById(pl.q, sid)?.name ?? sid} on ${real.bus}`;
    if (gap(r, name, f.missing, id)) continue;
    const got = twin ? taken(pl, r, 'realizations', twin.c, twin.c, f.next, (_, x) => x, (x) => x) : { record: f.next, row: f.next };
    if ('problem' in got) { pl.out(r, name, got.problem, id); continue; }
    now.set(id, { r: t.is, c: got.record, was: twin?.was });
    say(id, r, name, twin, twin ? { changed: !same(twin.c, got.row) } : f);
  }

  /** The channel a row is about, by the ID it has in the file. One of this file is not in the project yet. */
  const channelOf = (r: Rec): string | undefined => {
    const text = pl.text(r, 'channel');
    if (text !== undefined && now.has(text)) return text;
    const hit = text === undefined ? undefined : pl.find('channel', text);
    if (hit && 'is' in hit && now.has(hit.is)) return hit.is;
    pl.out(r, pl.nameIn(r), text === undefined ? 'Channel ID is missing.' : `There is no analog channel ${text} in the project, or its row in the file is left out.`);
    return undefined;
  };
  const endOf = (r: Rec): { lru?: string; end: 'source' | 'receiver' | 'cable' } | undefined => {
    const end = pl.text(r, 'end') as 'source' | 'receiver' | 'cable' | undefined;
    const lru = pl.text(r, 'lru');
    const hit = lru === undefined ? undefined : pl.find('lru', lru);
    if (!end || (hit && 'problem' in hit)) { pl.out(r, pl.nameIn(r), hit && 'problem' in hit ? hit.problem : 'End is missing.'); return undefined; }
    return { end, ...(hit ? { lru: hit.is } : {}) };
  };
  const theEnd = (c: AnalogChannel, x: { lru?: string; end: string }): AnalogEnd | undefined => (x.end === 'source' ? (c.source && (!x.lru || c.source.device === x.lru) ? c.source : undefined) : c.receivers.find((e) => e.device === x.lru || (!x.lru && c.receivers.length === 1)));
  const withEnd = (c: AnalogChannel, was: AnalogEnd | undefined, end: string, next: AnalogEnd): AnalogChannel =>
    (end === 'source' ? { ...c, source: next } : { ...c, receivers: was ? c.receivers.map((e) => (e === was ? next : e)) : [...c.receivers, next] });

  for (const r of pl.recs('ends', (x) => keyed(pl.text(x, 'channel'), pl.text(x, 'end'), pl.text(x, 'lru')))) {
    const id = channelOf(r);
    const e = id && endOf(r);
    if (!id || !e) continue;
    const it = now.get(id)!;
    const name = `${e.end === 'source' ? 'Source' : 'Receiver'} ${e.lru ?? ''} of ${id}`;
    if (!e.lru) { pl.out(r, name, 'LRU is missing.', id); continue; }
    const was = theEnd(it.c, e);
    if (e.end === 'source' && it.c.source && !was) { pl.out(r, name, `The source of ${id} is ${it.c.source.device}. An import does not change that.`, id); continue; }
    const f = pl.fill(r, was, was ?? ({ device: e.lru } as AnalogEnd));
    if (gap(r, name, f.missing, id)) continue;
    const got = was ? taken<AnalogChannel, AnalogEnd>(pl, r, 'realizations', it.c, was, f.next, (c, x) => withEnd(c, theEnd(c, e), e.end, x), (c) => theEnd(c, e)!) : { record: withEnd(it.c, was, e.end, f.next), row: f.next };
    if ('problem' in got) { pl.out(r, name, got.problem, id); continue; }
    now.set(id, { ...it, c: got.record });
    say(id, r, name, was, was ? { changed: !same(was, got.row) } : f);
  }
  for (const r of pl.recs('figures', (x) => keyed(pl.text(x, 'channel'), pl.text(x, 'end'), pl.text(x, 'lru'), pl.text(x, 'figure')))) {
    const id = channelOf(r);
    const e = id && endOf(r);
    if (!id || !e) continue;
    const it = now.get(id)!;
    const figure = pl.text(r, 'figure');
    const name = `${columnOf('figures', 'figure').choices!.find(([v]) => v === figure)?.[1] ?? 'Figure'} of ${e.lru ?? 'the cable'} on ${id}`;
    const holder = e.end === 'cable' ? it.c.cable ?? {} : theEnd(it.c, e);
    if (!figure || !holder) { pl.out(r, name, !figure ? 'Figure is missing or not known.' : `${id} has no such end.`, id); continue; }
    if ((figure === 'resistanceOhm') !== (e.end === 'cable')) { pl.out(r, name, 'This figure does not belong to this end.', id); continue; }
    const span = isSpan(figure);
    const old = at(holder, figure) as Record<string, unknown> | undefined;
    const was = old && (span ? { ...old, value: old.worst } : old);
    const f = pl.fill(r, was, was ?? {});
    if (gap(r, name, f.missing, id)) continue;
    const holderIn = (c: AnalogChannel) => (e.end === 'cable' ? c.cable ?? {} : theEnd(c, e)!);
    const asRow = (x: Record<string, unknown> | undefined) => (x && (span ? { ...x, value: x.worst } : x)) ?? {};
    const set = (c: AnalogChannel, row: object) => {
      const { worst: _worst, value, nominal, ...rest } = row as Record<string, unknown>;
      const next = put(holderIn(c), figure, span ? { ...(nominal === undefined ? {} : { nominal }), worst: value, ...rest } : { value, ...rest });
      return e.end === 'cable' ? { ...c, cable: next } : withEnd(c, theEnd(c, e), e.end, next as AnalogEnd);
    };
    const got = taken<AnalogChannel, object>(pl, r, 'realizations', it.c, was, f.next, set, (c) => asRow(at(holderIn(c), figure) as Record<string, unknown> | undefined));
    if ('problem' in got) { pl.out(r, name, got.problem, id); continue; }
    now.set(id, { ...it, c: got.record });
    say(id, r, name, old, was ? { changed: !same(was, got.row) } : f);
  }

  for (const [id, rows] of told) {
    const it = now.get(id)!;
    const real = pl.q.realizations.find((x) => x.id === it.r) as Realization;
    const [wrong] = shapeProblems('realizations', [{ ...real, channels: [it.c] }]);
    if (wrong) {
      for (const x of rows) pl.out(x.rec, x.name, `${id} is left out as a whole: ${!it.c.source ? 'it has no source' : `${wrong.path.replace(/^.*channels\[0\]\.?/, '')} needs ${wrong.expected} and has ${wrong.actual}`}.`, id);
      if (it.was) now.set(id, { ...it, c: it.was }); else now.delete(id);
    } else for (const x of rows) pl.tell(x.rec, x.state, x.name, id);
  }
  const by = new Map<string, AnalogChannel[]>();
  for (const { r, c } of now.values()) by.set(r, [...(by.get(r) ?? []), c]);
  pl.q = editTransmission(pl.q, (r) => by.has(r.id), (r) => (same(r.channels, by.get(r.id)) ? r : { ...r, channels: by.get(r.id) }));
}
